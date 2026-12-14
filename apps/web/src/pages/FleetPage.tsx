import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Page, UserRecord, Vehicle, Warehouse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { kg, money, secOfDay, shortId } from '../components/format';
import { StatusBadge } from '../components/StatusBadge';
import { Empty, ErrorState, QueryState } from '../components/states';

/** Fleet and driver management: vehicles, depots, drivers and maintenance status. */
export default function FleetPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const vehicles = useQuery({
    queryKey: ['vehicles'],
    queryFn: () => client.get<Page<Vehicle>>('/vehicles?limit=100'),
  });
  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => client.get<Page<Warehouse>>('/warehouses?limit=100'),
  });
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => client.get<Page<UserRecord>>('/users?limit=100'),
    enabled: hasRole('ADMIN'),
  });
  const depot = new Map((warehouses.data?.items ?? []).map((w) => [w.id, w.name]));
  const driver = new Map((users.data?.items ?? []).map((u) => [u.id, u.name]));
  const setStatus = useMutation({
    mutationFn: (v: { id: string; version: number; status: string }) =>
      client.patch(`/vehicles/${v.id}`, { version: v.version, status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vehicles'] }),
  });
  const canManage = hasRole('ADMIN', 'DISPATCHER');

  return (
    <>
      <h1>Fleet</h1>
      <p className="page-description">
        Vehicle availability, driver assignments, and capacity for delivery planning
      </p>
      <QueryState
        query={vehicles}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No vehicles yet." />}
      >
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Vehicle</th>
                <th>Status</th>
                <th>Depot</th>
                <th>Driver</th>
                <th className="num">Capacity</th>
                <th>Equipment</th>
                <th>Shift (UTC)</th>
                <th className="num">Cost / km</th>
                {canManage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {d.items.map((v) => (
                <tr key={v.id}>
                  <td>{v.name}</td>
                  <td>
                    <StatusBadge status={v.status} />
                  </td>
                  <td>{depot.get(v.depotWarehouseId) ?? shortId(v.depotWarehouseId)}</td>
                  <td>{v.driverId ? (driver.get(v.driverId) ?? shortId(v.driverId)) : '—'}</td>
                  <td className="num">
                    {kg(v.capacity.weightG)} · {(v.capacity.volumeCm3 / 1_000_000).toFixed(1)} m³
                  </td>
                  <td>{v.equipment.join(', ') || '—'}</td>
                  <td>
                    {secOfDay(v.shift.startSec)}–{secOfDay(v.shift.endSec)}
                  </td>
                  <td className="num">{money(v.costPerKmMinor)}</td>
                  {canManage ? (
                    <td>
                      {v.status === 'AVAILABLE' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setStatus.mutate({
                              id: v.id,
                              version: v.version,
                              status: 'MAINTENANCE',
                            })
                          }
                        >
                          Send to maintenance
                        </button>
                      ) : v.status === 'MAINTENANCE' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setStatus.mutate({ id: v.id, version: v.version, status: 'AVAILABLE' })
                          }
                        >
                          Return to service
                        </button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
      {setStatus.error ? <ErrorState error={setStatus.error} /> : null}
    </>
  );
}
