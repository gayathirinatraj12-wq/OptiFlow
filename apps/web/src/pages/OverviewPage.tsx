import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { AnalyticsSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dash, dateTime, km, pct } from '../components/format';
import { Icon } from '../components/Icon';
import { QueryState } from '../components/states';

const statusNames: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING: 'Pending',
  RESERVED: 'Reserved',
  PLANNED: 'Planned',
  DISPATCHED: 'On the road',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};
const statusColors: Record<string, string> = {
  DRAFT: '#cbd5e1',
  PENDING: '#e9ad45',
  RESERVED: '#5b9eae',
  PLANNED: '#7583bd',
  DISPATCHED: '#0f8c79',
  DELIVERED: '#49b591',
  FAILED: '#d47373',
  CANCELLED: '#9aa6ae',
};

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
      </div>
      <strong className="metric-value">{value}</strong>
      <span className="metric-hint">{hint}</span>
    </div>
  );
}

export default function OverviewPage() {
  const { client, hasRole } = useAuth();
  const query = useQuery({
    queryKey: ['analytics'],
    queryFn: () => client.get<AnalyticsSummary>('/analytics/summary'),
  });
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Operations overview</h1>
          <p className="page-description">Orders, stock, and deliveries across your workspace</p>
        </div>
        <Link
          className="button primary"
          to={hasRole('ADMIN', 'DISPATCHER') ? '/planning' : '/orders'}
        >
          <Icon name="planning" size={17} />
          {hasRole('ADMIN', 'DISPATCHER') ? 'Create a delivery plan' : 'Explore orders'}
          <Icon name="arrow" size={16} />
        </Link>
      </div>
      <QueryState query={query}>
        {(s) => {
          const statuses = Object.entries(s.orders.byStatus);
          const total = statuses.reduce((n, [, count]) => n + count, 0);
          const exceptions =
            s.exceptions.failedOrders + s.exceptions.stalePlans + s.exceptions.failedPlans;
          return (
            <>
              <div className="metrics-grid">
                <Metric
                  label="Open orders"
                  value={s.orders.open}
                  hint="From intake through dispatch"
                />
                <Metric
                  label="Delivered orders"
                  value={s.orders.delivered}
                  hint={`${s.orders.total} orders in your workspace`}
                />
                <Metric
                  label="On-time deliveries"
                  value={pct(s.onTimeRate)}
                  hint={
                    s.onTimeDenominator
                      ? `Based on ${s.onTimeDenominator} deliveries`
                      : 'Available after your first delivery'
                  }
                />
                <Metric
                  label="Fleet weight utilization"
                  value={pct(s.utilization.weight)}
                  hint={`${s.utilization.trips} non-cancelled trips`}
                />
              </div>
              <div className="overview-columns">
                <section className="card pipeline-card">
                  <div className="section-heading">
                    <div>
                      <h2>Order pipeline</h2>
                    </div>
                    <Link to="/orders">
                      View orders <span aria-hidden="true">↗</span>
                    </Link>
                  </div>
                  <div className="pipeline-content">
                    <div
                      className="order-distribution"
                      role="img"
                      aria-label={`Order distribution: ${statuses.map(([status, count]) => `${statusNames[status] ?? status}: ${count}`).join(', ')}`}
                    >
                      <p>
                        <strong>{total.toLocaleString()}</strong> orders across the delivery
                        workflow
                      </p>
                      <div className="order-distribution-bar">
                        {statuses
                          .filter(([, count]) => count > 0)
                          .map(([status, count]) => (
                            <span
                              key={status}
                              style={{
                                width: `${(count / Math.max(total, 1)) * 100}%`,
                                background: statusColors[status] ?? '#9aa6ae',
                              }}
                            />
                          ))}
                      </div>
                    </div>
                    <div className="status-legend">
                      {statuses.map(([status, count]) => (
                        <Link key={status} to={`/orders?status=${status}`}>
                          <span
                            className="legend-dot"
                            style={{ background: statusColors[status] ?? '#9aa6ae' }}
                          />
                          <span>{statusNames[status] ?? status}</span>
                          <strong>{count}</strong>
                        </Link>
                      ))}
                    </div>
                  </div>
                </section>
                <section className="card journey-card">
                  <h2>Delivery workflow</h2>
                  <p className="muted">Move from incoming orders to assigned routes</p>
                  <ol className="journey-list">
                    <li>
                      <span>01</span>
                      <div>
                        <Link to="/orders">Review & reserve</Link>
                        <small>Check orders and hold their stock.</small>
                      </div>
                      <Icon name="arrow" size={17} />
                    </li>
                    <li>
                      <span>02</span>
                      <div>
                        <Link to="/planning">Plan & compare</Link>
                        <small>See routes, constraints and trade-offs.</small>
                      </div>
                      <Icon name="arrow" size={17} />
                    </li>
                    <li>
                      <span>03</span>
                      <div>
                        {hasRole('ADMIN', 'DISPATCHER') ? (
                          <Link to="/dispatch">Dispatch & follow</Link>
                        ) : (
                          <span>Delivery results</span>
                        )}
                        <small>Track trips and completed deliveries.</small>
                      </div>
                      <Icon name="arrow" size={17} />
                    </li>
                  </ol>
                </section>
              </div>
              <div className="section-heading">
                <div>
                  <h2>Warehouse availability</h2>
                </div>
                <Link to="/inventory">Open inventory ↗</Link>
              </div>
              <div className="warehouse-grid">
                {s.stock.length ? (
                  s.stock.map((w) => (
                    <Link
                      key={w.warehouseId}
                      className="warehouse-card"
                      to={`/inventory?warehouse=${encodeURIComponent(w.warehouseId)}`}
                    >
                      <div className="row">
                        <div>
                          <h3>{w.name}</h3>
                        </div>
                        <span className="spacer" />
                        <Icon name="arrow" size={17} />
                      </div>
                      <div className="stock-numbers">
                        <div>
                          <strong>{w.available.toLocaleString()}</strong>
                          <small>Available units</small>
                        </div>
                        <div>
                          <strong>{w.reserved.toLocaleString()}</strong>
                          <small>Reserved units</small>
                        </div>
                      </div>
                      <div
                        className="stock-track"
                        role="img"
                        aria-label={`${w.reserved} of ${w.onHand} units reserved`}
                      >
                        <span
                          style={{
                            width: `${Math.min(100, w.onHand > 0 ? (w.reserved / w.onHand) * 100 : 0)}%`,
                          }}
                        />
                      </div>
                      <small className="muted">{w.onHand.toLocaleString()} units on hand</small>
                    </Link>
                  ))
                ) : (
                  <div className="state">No stock recorded. Add inventory to get started.</div>
                )}
              </div>
              <div className="overview-columns bottom-panels">
                <section className="card">
                  <div className="section-heading">
                    <h2>Delivery performance</h2>
                    <Icon name="route" />
                  </div>
                  <div className="performance-row">
                    <span>Planned distance</span>
                    <strong>{km(s.distance.plannedM)}</strong>
                  </div>
                  <div className="performance-row">
                    <span>Tracked distance</span>
                    <strong>{km(s.distance.actualM)}</strong>
                  </div>
                  <div className="performance-row">
                    <span>Volume utilization</span>
                    <strong>{pct(s.utilization.volume)}</strong>
                  </div>
                  <p className="muted">
                    Distance covers {s.distance.completedTrips} completed trips. Tracked distance
                    uses reported positions.
                  </p>
                </section>
                <section className="card">
                  <div className="section-heading">
                    <h2>Needs attention</h2>
                    <span className={`badge ${exceptions ? 'badge-warn' : 'badge-ok'}`}>
                      {exceptions ? `${exceptions} exceptions` : 'No exceptions'}
                    </span>
                  </div>
                  <div className="performance-row">
                    <span>Failed orders / stops</span>
                    <strong>
                      {s.exceptions.failedOrders} / {s.exceptions.failedStops}
                    </strong>
                  </div>
                  <div className="performance-row">
                    <span>Stale / failed plans</span>
                    <strong>
                      {s.exceptions.stalePlans} / {s.exceptions.failedPlans}
                    </strong>
                  </div>
                  <div className="performance-row">
                    <span>Unserved in latest plan</span>
                    <strong>{s.orders.unservedInLatestPlan ?? dash}</strong>
                  </div>
                  <p className="muted">Open a plan to see why an order could not be served.</p>
                </section>
              </div>
              <p className="data-freshness">Workspace data · Updated {dateTime(s.generatedAt)}</p>
            </>
          );
        }}
      </QueryState>
    </>
  );
}
