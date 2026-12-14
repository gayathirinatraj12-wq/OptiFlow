import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { newIdempotencyKey } from '../api/client';
import type { Page, Trip } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { shortId, time } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, ErrorState, QueryState } from '../components/states';

/** Driver view (FR-13): only the driver's own trips; acknowledge, start, arrive, complete, fail. */
export default function DriverTripsPage() {
  const { client } = useAuth();
  const qc = useQueryClient();
  const trips = useQuery({
    queryKey: ['trips'],
    queryFn: () => client.get<Page<Trip>>('/trips?limit=20'),
  });
  const [failReason, setFailReason] = useState('Customer unavailable');
  const send = useMutation({
    mutationFn: ({
      trip,
      type,
      stopId,
      reason,
    }: {
      trip: Trip;
      type: string;
      stopId?: string;
      reason?: string;
    }) =>
      client.post(
        `/trips/${trip.id}/events`,
        {
          sequence: trip.lastSequence + 1,
          type,
          stopId,
          reason,
          observedAt: new Date().toISOString(),
        },
        { idempotencyKey: newIdempotencyKey() },
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: ['trips'] }),
  });

  return (
    <>
      <h1>My trips</h1>
      <p className="page-description">Your assigned deliveries, stops, and next actions</p>
      <QueryState
        query={trips}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="You have no assigned trips." />}
      >
        {(d) => (
          <>
            {d.items.map((t) => (
              <section key={t.id} className="card" aria-label={`Trip ${shortId(t.id)}`}>
                <div className="row">
                  <strong>Trip {shortId(t.id)}</strong>
                  <StatusBadge status={t.status} />
                  <span className="spacer" />
                  {t.status === 'DISPATCHED' ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => send.mutate({ trip: t, type: 'ACKNOWLEDGE' })}
                    >
                      Acknowledge
                    </button>
                  ) : null}
                  {t.status === 'ACKNOWLEDGED' ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => send.mutate({ trip: t, type: 'START' })}
                    >
                      Start trip
                    </button>
                  ) : null}
                </div>
                <table className="table" style={{ marginTop: '0.75rem' }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Stop</th>
                      <th>Planned</th>
                      <th>ETA</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {t.stops.map((s) => (
                      <tr key={s._id}>
                        <td>{s.sequence + 1}</td>
                        <td>{s.nodeId}</td>
                        <td>{time(s.plannedArrival)}</td>
                        <td>{time(s.eta)}</td>
                        <td>
                          <StatusBadge status={s.status} />
                        </td>
                        <td>
                          {t.status === 'IN_PROGRESS' && s.status === 'PENDING' ? (
                            <button
                              type="button"
                              onClick={() =>
                                send.mutate({ trip: t, type: 'ARRIVE', stopId: s._id })
                              }
                            >
                              Arrived
                            </button>
                          ) : null}
                          {t.status === 'IN_PROGRESS' && s.status === 'ARRIVED' ? (
                            <div className="row">
                              <button
                                type="button"
                                className="primary"
                                onClick={() =>
                                  send.mutate({ trip: t, type: 'COMPLETE', stopId: s._id })
                                }
                              >
                                Delivered
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() =>
                                  send.mutate({
                                    trip: t,
                                    type: 'FAIL',
                                    stopId: s._id,
                                    reason: failReason,
                                  })
                                }
                              >
                                Failed
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
            <label style={{ maxWidth: 360 }}>
              Reason used when reporting a failed delivery
              <input
                value={failReason}
                onChange={(e) => setFailReason(e.target.value)}
                maxLength={200}
              />
            </label>
          </>
        )}
      </QueryState>
      {send.error ? <ErrorState error={send.error} /> : null}
    </>
  );
}
