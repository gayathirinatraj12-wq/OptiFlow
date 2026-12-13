import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { newIdempotencyKey } from '../api/client';
import type { InventoryRecord, Page, Warehouse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { secOfDay } from '../components/format';
import { Empty, ErrorState, QueryState } from '../components/states';

export default function InventoryPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => client.get<Page<Warehouse>>('/warehouses?limit=100') });
  const inventory = useQuery({ queryKey: ['inventory'], queryFn: () => client.get<Page<InventoryRecord>>('/inventory?limit=100') });
  const names = new Map((warehouses.data?.items ?? []).map((w) => [w.id, w.name]));

  const [form, setForm] = useState({ warehouseId: '', sku: '', delta: 0, reason: 'RECEIPT' });
  const [key, setKey] = useState(newIdempotencyKey);
  const adjust = useMutation({
    mutationFn: () => client.post('/inventory/adjustments', form, { idempotencyKey: key }),
    onSuccess: () => {
      setKey(newIdempotencyKey());
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    adjust.mutate();
  };

  return (
    <>
      <h1>Warehouse inventory</h1>
      <QueryState query={warehouses} isEmpty={(d) => d.items.length === 0} empty={<Empty title="No warehouses yet." />}>
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Warehouse</th>
                <th>Graph node</th>
                <th>Hours (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((w) => (
                <tr key={w.id}>
                  <td>{w.name}</td>
                  <td>{w.nodeId}</td>
                  <td>
                    {secOfDay(w.hours.startSec)}–{secOfDay(w.hours.endSec)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>

      <h2>Stock</h2>
      <QueryState query={inventory} isEmpty={(d) => d.items.length === 0} empty={<Empty title="No stock recorded yet." />}>
        {(d) => (
          <table className="table">
            <thead>
              <tr>
                <th>Warehouse</th>
                <th>SKU</th>
                <th className="num">On hand</th>
                <th className="num">Reserved</th>
                <th className="num">Available</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((i) => (
                <tr key={i.id}>
                  <td>{names.get(i.warehouseId) ?? i.warehouseId}</td>
                  <td>{i.sku}</td>
                  <td className="num">{i.onHand}</td>
                  <td className="num">{i.reserved}</td>
                  <td className="num">{i.available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>

      {hasRole('ADMIN', 'WAREHOUSE_OPERATOR') ? (
        <>
          <h2>Record an adjustment</h2>
          <form className="form-inline card" onSubmit={submit}>
            <label>
              Warehouse
              <select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
                <option value="">Choose…</option>
                {(warehouses.data?.items ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              SKU
              <input required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            </label>
            <label>
              Change
              <input type="number" required value={form.delta} onChange={(e) => setForm({ ...form, delta: Number(e.target.value) })} />
            </label>
            <label>
              Reason
              <select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>
                <option>RECEIPT</option>
                <option>COUNT_CORRECTION</option>
                <option>DAMAGE</option>
                <option>RETURN</option>
              </select>
            </label>
            <button className="primary" type="submit" disabled={adjust.isPending || form.delta === 0}>
              Save
            </button>
          </form>
          {adjust.error ? <ErrorState error={adjust.error} /> : null}
          {adjust.isSuccess ? <div className="notice" role="status">Adjustment recorded.</div> : null}
        </>
      ) : null}
    </>
  );
}
