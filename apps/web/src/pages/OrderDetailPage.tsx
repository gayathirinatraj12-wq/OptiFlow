import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { newIdempotencyKey } from '../api/client';
import type { Order } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dateTime, kg, shortId } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorState, QueryState } from '../components/states';
import { BackLink } from '../components/BackLink';

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['orders', id],
    queryFn: () => client.get<Order>(`/orders/${id}`),
  });
  const [key] = useState(newIdempotencyKey);
  const refresh = () => qc.invalidateQueries({ queryKey: ['orders'] });
  const reserve = useMutation({
    mutationFn: () =>
      client.post(`/orders/${id}/reserve`, {}, { idempotencyKey: `reserve-${key}` }),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (version: number) =>
      client.post(`/orders/${id}/cancel`, { version }, { idempotencyKey: `cancel-${key}` }),
    onSuccess: refresh,
  });
  const submit = useMutation({
    mutationFn: (version: number) => client.post(`/orders/${id}/submit`, { version }),
    onSuccess: refresh,
  });
  const canWrite = hasRole('ADMIN', 'DISPATCHER');

  return (
    <>
      <BackLink to="/orders" label="Back to orders" />
      <QueryState query={query}>
        {(o) => (
          <>
            <div className="row">
              <h1>Order {o.externalRef}</h1>
              <StatusBadge status={o.status} />
            </div>
            <p className="page-description">Delivery details, order items, and available actions</p>
            <div className="card">
              <dl className="grid">
                <div>
                  <dt className="muted">Destination node</dt>
                  <dd>{o.destination.nodeId}</dd>
                </div>
                <div>
                  <dt className="muted">Window</dt>
                  <dd>
                    {dateTime(o.window.earliest)} – {dateTime(o.window.latest)} (
                    {o.window.hard ? 'hard' : 'soft'})
                  </dd>
                </div>
                <div>
                  <dt className="muted">Priority</dt>
                  <dd>{o.priority}</dd>
                </div>
                <div>
                  <dt className="muted">Load</dt>
                  <dd>
                    {kg(o.weightG)} · {(o.volumeCm3 / 1000).toFixed(1)} L
                  </dd>
                </div>
                <div>
                  <dt className="muted">Warehouse</dt>
                  <dd>{shortId(o.warehouseId)}</dd>
                </div>
                <div>
                  <dt className="muted">Attempt</dt>
                  <dd>{o.attempt}</dd>
                </div>
              </dl>
            </div>
            <h2>Items</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th className="num">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {o.items.map((i) => (
                  <tr key={i.sku}>
                    <td>{i.sku}</td>
                    <td className="num">{i.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row" style={{ marginTop: '1rem' }}>
              {o.status === 'DRAFT' && canWrite ? (
                <button
                  type="button"
                  onClick={() => submit.mutate(o.version)}
                  disabled={submit.isPending}
                >
                  Submit
                </button>
              ) : null}
              {o.status === 'PENDING' && hasRole('ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR') ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => reserve.mutate()}
                  disabled={reserve.isPending}
                >
                  Reserve stock
                </button>
              ) : null}
              {['DRAFT', 'PENDING', 'RESERVED'].includes(o.status) && canWrite ? (
                <button
                  type="button"
                  className="danger"
                  onClick={() => cancel.mutate(o.version)}
                  disabled={cancel.isPending}
                >
                  Cancel order
                </button>
              ) : null}
            </div>
            {[reserve.error, cancel.error, submit.error].filter(Boolean).map((e, i) => (
              <ErrorState key={i} error={e} />
            ))}
          </>
        )}
      </QueryState>
    </>
  );
}
