import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import type { Page, Plan, Trip } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { km, shortId, time } from '../components/format';
import { RouteMap } from '../components/RouteMap';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, ErrorState, QueryState } from '../components/states';
import { useGraphNodes } from '../hooks/useGraphNodes';

/** Dispatch board: approved and active plans, their trips, live positions and simulation. */
export default function DispatchBoardPage() {
  const { client } = useAuth();
  const qc = useQueryClient();
  const location = useLocation();
  const plans = useQuery({
    queryKey: ['plans'],
    queryFn: () => client.get<Page<Plan>>('/plans?limit=50'),
  });
  const trips = useQuery({
    queryKey: ['trips'],
    queryFn: () => client.get<Page<Trip>>('/trips?limit=100'),
    refetchInterval: 5_000,
  });
  const { coords } = useGraphNodes();
  const simulate = useMutation({
    mutationFn: (tripId: string) => client.post(`/trips/${tripId}/simulate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trips'] }),
  });
  const active = (plans.data?.items ?? []).filter((p) =>
    ['APPROVED', 'DISPATCHED'].includes(p.status),
  );
  const activeTrips = (trips.data?.items ?? []).filter(
    (t) => !['COMPLETED', 'CANCELLED'].includes(t.status),
  );

  return (
    <>
      <h1>Dispatch board</h1>
      <p className="page-description">
        Follow your active routes and delivery progress in one place.
      </p>
      <div className="notice">
        Start in <Link to="/planning">Planning</Link>: generate, approve, then dispatch a plan.{' '}
        <strong>Simulate</strong> replays a dispatched trip and records its delivery outcomes.
      </div>
      <QueryState
        query={plans}
        isEmpty={() => active.length === 0}
        empty={<Empty title="No approved or dispatched plans." />}
      >
        {() => (
          <table className="table">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Status</th>
                <th className="num">Planned distance</th>
              </tr>
            </thead>
            <tbody>
              {active.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link
                      to={`/plans/${p.id}`}
                      state={{ returnTo: location.pathname + location.search }}
                    >
                      {shortId(p.id)}
                    </Link>
                  </td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="num">{km(p.objective?.distanceM)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>

      <h2>Trips</h2>
      <QueryState
        query={trips}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No trips yet." />}
      >
        {(d) => (
          <>
            <RouteMap
              routes={activeTrips.map((t) => ({
                id: t.id,
                label: `Trip ${shortId(t.id)}`,
                path: t.legs
                  .flatMap((l) => l.nodes)
                  .map((n) => coords.get(n))
                  .filter((p): p is [number, number] => Boolean(p)),
                stops: t.stops
                  .map((s) => ({
                    label: `${s.sequence + 1}. ${s.status}`,
                    position: coords.get(s.nodeId),
                  }))
                  .filter((s): s is { label: string; position: [number, number] } =>
                    Boolean(s.position),
                  ),
              }))}
              markers={activeTrips
                .filter((t) => t.position)
                .map((t) => ({
                  label: `Vehicle ${shortId(t.vehicleId)}`,
                  position: [t.position!.lat, t.position!.lng] as [number, number],
                  colour: '#111827',
                }))}
            />
            <table className="table" style={{ marginTop: '1rem' }}>
              <thead>
                <tr>
                  <th>Trip</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>Next ETA</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.items.map((t) => {
                  const done = t.stops.filter(
                    (s) => s.status === 'COMPLETED' || s.status === 'FAILED',
                  ).length;
                  const next = t.stops.find(
                    (s) => s.status === 'PENDING' || s.status === 'ARRIVED',
                  );
                  return (
                    <tr key={t.id}>
                      <td>{shortId(t.id)}</td>
                      <td>{shortId(t.planId)}</td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td>
                        {done}/{t.stops.length} stops
                      </td>
                      <td>{next ? time(next.eta ?? next.plannedArrival) : '—'}</td>
                      <td>
                        {['DISPATCHED', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(t.status) ? (
                          <button
                            type="button"
                            onClick={() => simulate.mutate(t.id)}
                            disabled={simulate.isPending}
                          >
                            Simulate
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </QueryState>
      {simulate.error ? <ErrorState error={simulate.error} /> : null}
    </>
  );
}
