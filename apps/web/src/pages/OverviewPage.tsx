import { useQuery } from '@tanstack/react-query';
import type { AnalyticsSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dash, dateTime, km, pct } from '../components/format';
import { QueryState } from '../components/states';

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint ? <div className="muted">{hint}</div> : null}
    </div>
  );
}

/** FR-16 operations overview. Missing data is shown as “—” with a reason, never as zero. */
export default function OverviewPage() {
  const { client } = useAuth();
  const query = useQuery({ queryKey: ['analytics'], queryFn: () => client.get<AnalyticsSummary>('/analytics/summary') });
  return (
    <>
      <h1>Operations overview</h1>
      <QueryState query={query}>
        {(s) => (
          <>
            <div className="grid">
              <Tile label="Open orders" value={s.orders.open} hint="Draft through dispatched" />
              <Tile label="Delivered" value={s.orders.delivered} />
              <Tile
                label="Unserved in latest plan"
                value={s.orders.unservedInLatestPlan ?? dash}
                hint={s.orders.unservedInLatestPlan == null ? 'No plan yet' : undefined}
              />
              <Tile
                label="On-time rate"
                value={pct(s.onTimeRate)}
                hint={s.onTimeDenominator === 0 ? 'No delivered orders with a valid window' : `${s.onTimeDenominator} deliveries`}
              />
              <Tile label="Planned distance" value={km(s.distance.plannedM)} hint={`${s.distance.completedTrips} completed trips`} />
              <Tile
                label="Tracked distance"
                value={km(s.distance.actualM)}
                hint={s.distance.actualM == null ? 'No completed trips' : 'From position reports'}
              />
              <Tile label="Weight utilization" value={pct(s.utilization.weight)} hint={`${s.utilization.trips} trips`} />
              <Tile label="Volume utilization" value={pct(s.utilization.volume)} />
            </div>

            <h2>Exceptions</h2>
            <div className="grid">
              <Tile label="Failed stops" value={s.exceptions.failedStops} />
              <Tile label="Failed orders" value={s.exceptions.failedOrders} />
              <Tile label="Stale plans" value={s.exceptions.stalePlans} />
              <Tile label="Failed plans" value={s.exceptions.failedPlans} />
            </div>

            <h2>Orders by status</h2>
            <table className="table">
              <thead>
                <tr>
                  {Object.keys(s.orders.byStatus).map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {Object.values(s.orders.byStatus).map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              </tbody>
            </table>

            <h2>Warehouse stock</h2>
            {s.stock.length === 0 ? (
              <p className="muted">No stock recorded.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Warehouse</th>
                    <th className="num">On hand</th>
                    <th className="num">Reserved</th>
                    <th className="num">Available</th>
                  </tr>
                </thead>
                <tbody>
                  {s.stock.map((w) => (
                    <tr key={w.warehouseId}>
                      <td>{w.name}</td>
                      <td className="num">{w.onHand}</td>
                      <td className="num">{w.reserved}</td>
                      <td className="num">{w.available}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="muted">Generated {dateTime(s.generatedAt)}</p>
          </>
        )}
      </QueryState>
    </>
  );
}
