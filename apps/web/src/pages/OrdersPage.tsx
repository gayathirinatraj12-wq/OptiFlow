import { OrderStatus } from '@optiflow/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Order, Page } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { kg, time } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, QueryState } from '../components/states';

/** Order list with indexed filters (status, exact reference) and cursor pagination. */
export default function OrdersPage() {
  const { client, hasRole } = useAuth();
  const [status, setStatus] = useState('');
  const [ref, setRef] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['orders', status, ref],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (ref) p.set('externalRef', ref);
      if (pageParam) p.set('cursor', pageParam);
      return client.get<Page<Order>>(`/orders?${p.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  return (
    <>
      <div className="row">
        <h1>Orders</h1>
        <span className="spacer" />
        {hasRole('ADMIN', 'DISPATCHER') ? (
          <Link className="button" to="/orders/import">
            Import orders
          </Link>
        ) : null}
      </div>
      <div className="form-inline card">
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {Object.values(OrderStatus).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          External reference
          <input value={ref} onChange={(e) => setRef(e.target.value.trim())} placeholder="Exact match" maxLength={64} />
        </label>
      </div>
      <QueryState
        query={query}
        isEmpty={(d) => d.pages[0]!.items.length === 0}
        empty={<Empty title="No orders match these filters." />}
      >
        {(data) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Status</th>
                  <th className="num">Priority</th>
                  <th>Window</th>
                  <th className="num">Weight</th>
                  <th>Destination</th>
                </tr>
              </thead>
              <tbody>
                {data.pages.flatMap((p) =>
                  p.items.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link to={`/orders/${o.id}`}>{o.externalRef}</Link>
                      </td>
                      <td>
                        <StatusBadge status={o.status} />
                      </td>
                      <td className="num">{o.priority}</td>
                      <td>
                        {time(o.window.earliest)}–{time(o.window.latest)} {o.window.hard ? '' : '(soft)'}
                      </td>
                      <td className="num">{kg(o.weightG)}</td>
                      <td>{o.destination.nodeId}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            {query.hasNextPage ? (
              <button type="button" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            ) : null}
          </>
        )}
      </QueryState>
    </>
  );
}
