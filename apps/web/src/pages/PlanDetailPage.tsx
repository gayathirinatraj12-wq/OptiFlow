import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, newIdempotencyKey } from '../api/client';
import type { Objective, Plan, PlannedRoute } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dash, kg, km, minutes, money, ms, reasonLabel, shortId, time } from '../components/format';
import { RouteMap, type MapRoute } from '../components/RouteMap';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorState, Loading, QueryState } from '../components/states';
import { useGraphNodes } from '../hooks/useGraphNodes';
import { BackLink } from '../components/BackLink';

const ACTIVE = ['QUEUED', 'RUNNING'];

function delta(opt: number | undefined, base: number | undefined, lowerIsBetter = true) {
  if (opt == null || base == null || base === 0) return null;
  const change = (opt - base) / base;
  const better = lowerIsBetter ? change < 0 : change > 0;
  return (
    <span
      className={change === 0 ? '' : better ? 'better' : 'worse'}
    >{`${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}%`}</span>
  );
}

function Comparison({
  opt,
  base,
  unservedOpt,
  unservedBase,
}: {
  opt: Objective | null;
  base: Objective | null;
  unservedOpt: number;
  unservedBase: number;
}) {
  const rows: [string, (o: Objective) => number, (v: number) => string][] = [
    ['Unserved priority', (o) => o.unservedPriority, String],
    ['Distance', (o) => o.distanceM, km],
    ['Operating cost', (o) => o.operatingCostMinor, money],
    ['Soft lateness', (o) => o.latenessSec, minutes],
    ['Weighted score', (o) => o.weightedScore, (v) => v.toFixed(4)],
  ];
  return (
    <table className="table">
      <caption className="muted" style={{ textAlign: 'left' }}>
        Same snapshot, constraints and units for both. Lower is better.
      </caption>
      <thead>
        <tr>
          <th>Measure</th>
          <th className="num">Baseline (nearest neighbour + first fit)</th>
          <th className="num">Optimized</th>
          <th className="num">Change</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Unserved orders</td>
          <td className="num">{unservedBase}</td>
          <td className="num">{unservedOpt}</td>
          <td className="num">{delta(unservedOpt, unservedBase)}</td>
        </tr>
        {rows.map(([label, get, fmt]) => (
          <tr key={label}>
            <td>{label}</td>
            <td className="num">{base ? fmt(get(base)) : dash}</td>
            <td className="num">{opt ? fmt(get(opt)) : dash}</td>
            <td className="num">{opt && base ? delta(get(opt), get(base)) : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Candidate comparison with map, unserved panel, validation and approval controls (FR-18). */
export default function PlanDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['plans', id],
    queryFn: () => client.get<Plan>(`/plans/${id}`),
    refetchInterval: (q) => (q.state.data && ACTIVE.includes(q.state.data.status) ? 1500 : false),
  });
  const plan = query.data;
  const { coords } = useGraphNodes(plan?.snapshotRefs?.graphId);
  const [view, setView] = useState<'optimized' | 'baseline'>('optimized');
  const [dispatchKey] = useState(newIdempotencyKey);
  const refresh = () => qc.invalidateQueries({ queryKey: ['plans'] });
  const approve = useMutation({
    mutationFn: (version: number) => client.post<Plan>(`/plans/${id}/approve`, { version }),
    onSettled: refresh,
  });
  const dispatch = useMutation({
    mutationFn: () =>
      client.post<Plan>(`/plans/${id}/dispatch`, {}, { idempotencyKey: `dispatch-${dispatchKey}` }),
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: (version: number) => client.post(`/plans/${id}/cancel`, { version }),
    onSettled: refresh,
  });

  const routes: PlannedRoute[] = useMemo(
    () => (view === 'optimized' ? plan?.candidate?.routes : plan?.baseline?.solution?.routes) ?? [],
    [plan, view],
  );
  const mapRoutes: MapRoute[] = routes.map((r) => ({
    id: r.vehicleId,
    label: `Vehicle ${shortId(r.vehicleId)}`,
    path: r.legs
      .flatMap((l) => l.nodes)
      .map((n) => coords.get(n))
      .filter((p): p is [number, number] => Boolean(p)),
    stops: r.stops
      .map((s, k) => ({
        label: `${k + 1}. order ${shortId(s.orderId)} · ETA ${time(s.arrival)}`,
        position: coords.get(s.nodeId),
      }))
      .filter((s): s is { label: string; position: [number, number] } => Boolean(s.position)),
  }));

  const staleError =
    approve.error instanceof ApiError && approve.error.code === 'STALE_VERSION'
      ? approve.error
      : null;

  return (
    <>
      <BackLink to="/planning" label="Back to planning" />
      <QueryState query={query}>
        {(p) => (
          <>
            <div className="row">
              <h1>Plan {shortId(p.id)}</h1>
              <StatusBadge status={p.status} />
              <span className="spacer" />
              <a
                className="button"
                href="#"
                onClick={async (e) => {
                  e.preventDefault();
                  const csv = await client.request<string>(
                    'GET',
                    `/plans/${p.id}/export?format=csv`,
                    undefined,
                    { raw: true },
                  );
                  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `plan-${p.id}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                Export CSV
              </a>
            </div>
            <p className="page-description">
              Route comparison, validation results, and dispatch decisions
            </p>

            {ACTIVE.includes(p.status) ? (
              <div className="card">
                <Loading label={`Planning: ${p.progress?.stage ?? 'queued'}`} />
                <div className="progress" aria-hidden>
                  <div style={{ width: `${p.progress?.percent ?? 0}%` }} />
                </div>
              </div>
            ) : null}
            {p.status === 'FAILED' ? (
              <div className="notice bad" role="alert">
                Planning failed: {p.error}
              </div>
            ) : null}
            {p.status === 'STALE' ? (
              <div className="notice warn" role="alert">
                This candidate is stale: stock, orders, vehicles or the road graph changed after it
                was generated. Generate a new plan.
              </div>
            ) : null}
            {staleError ? (
              <div className="notice warn" role="alert">
                Approval refused — inputs changed:
                <ul>
                  {(
                    (
                      staleError.envelope.details as {
                        reasons?: { entity: string; id: string; reason: string }[];
                      }
                    )?.reasons ?? []
                  ).map((r, i) => (
                    <li key={i}>
                      {r.entity} {shortId(r.id)}: {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {p.candidate ? (
              <>
                <div className="grid">
                  <div className="tile">
                    <div className="label">Validation</div>
                    <div className="value">{p.validation?.passed ? 'Passed' : 'Failed'}</div>
                    <div className="muted">Independent checker</div>
                  </div>
                  <div className="tile">
                    <div className="label">Routes</div>
                    <div className="value">{p.candidate.routes.length}</div>
                  </div>
                  <div className="tile">
                    <div className="label">Runtime</div>
                    <div className="value">{ms(Number(p.metrics?.elapsedMs ?? NaN) || null)}</div>
                    <div className="muted">{String(p.metrics?.solveStatus ?? '')}</div>
                  </div>
                  <div className="tile">
                    <div className="label">Graph / algorithm</div>
                    <div className="value">v{p.snapshotRefs?.graphVersion ?? dash}</div>
                    <div className="muted">
                      {p.algorithm} {p.algorithmVersion}
                    </div>
                  </div>
                </div>

                <h2>Baseline vs optimized</h2>
                <Comparison
                  opt={p.objective}
                  base={p.baseline?.objective ?? null}
                  unservedOpt={p.unserved.length}
                  unservedBase={p.baseline?.unserved.length ?? 0}
                />
                {p.warnings.length > 0 ? (
                  <div className="notice warn" style={{ marginTop: '0.75rem' }}>
                    {p.warnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </div>
                ) : null}

                <div className="row" style={{ margin: '1rem 0' }}>
                  {hasRole('ADMIN', 'DISPATCHER') && p.status === 'CANDIDATE' ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => approve.mutate(p.version)}
                      disabled={approve.isPending}
                    >
                      Approve plan
                    </button>
                  ) : null}
                  {hasRole('ADMIN', 'DISPATCHER') && p.status === 'APPROVED' ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => dispatch.mutate()}
                      disabled={dispatch.isPending}
                    >
                      Dispatch
                    </button>
                  ) : null}
                  {hasRole('ADMIN', 'DISPATCHER') &&
                  ['CANDIDATE', 'APPROVED'].includes(p.status) ? (
                    <button
                      type="button"
                      className="danger"
                      onClick={() => cancel.mutate(p.version)}
                      disabled={cancel.isPending}
                    >
                      Cancel plan
                    </button>
                  ) : null}
                  {p.status === 'DISPATCHED' ? (
                    <Link to="/dispatch">Open dispatch board</Link>
                  ) : null}
                </div>
                {[approve.error, dispatch.error, cancel.error]
                  .filter((e) => e && e !== staleError)
                  .map((e, i) => (
                    <ErrorState key={i} error={e} />
                  ))}

                <h2>Unserved orders</h2>
                {p.unserved.length === 0 ? (
                  <p className="muted">Every order in the snapshot is served.</p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Order</th>
                        <th>Reason</th>
                        <th>Code</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.unserved.map((u) => (
                        <tr key={u.orderId}>
                          <td>
                            <Link to={`/orders/${u.orderId}`}>{shortId(u.orderId)}</Link>
                          </td>
                          <td>{u.detail ?? reasonLabel[u.reason] ?? u.reason}</td>
                          <td>
                            <code>{u.reason}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                <div className="row">
                  <h2>Routes</h2>
                  <div className="toggle" role="tablist" aria-label="Candidate">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === 'optimized'}
                      onClick={() => setView('optimized')}
                    >
                      Optimized
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === 'baseline'}
                      onClick={() => setView('baseline')}
                    >
                      Baseline
                    </button>
                  </div>
                </div>
                <RouteMap routes={mapRoutes} />
                <table className="table" style={{ marginTop: '1rem' }}>
                  <thead>
                    <tr>
                      <th>Vehicle</th>
                      <th className="num">Stops</th>
                      <th className="num">Distance</th>
                      <th className="num">Duration</th>
                      <th className="num">Load</th>
                      <th className="num">Cost</th>
                      <th>Window</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routes.map((r) => (
                      <tr key={r.vehicleId}>
                        <td>{shortId(r.vehicleId)}</td>
                        <td className="num">{r.stops.length}</td>
                        <td className="num">{km(r.distanceM)}</td>
                        <td className="num">{minutes(r.durationSec)}</td>
                        <td className="num">{kg(r.loadWeightG)}</td>
                        <td className="num">{money(r.costMinor)}</td>
                        <td>
                          {time(r.startTime)}–{time(r.endTime)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
          </>
        )}
      </QueryState>
    </>
  );
}
