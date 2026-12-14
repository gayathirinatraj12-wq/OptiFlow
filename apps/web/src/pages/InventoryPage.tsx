import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { newIdempotencyKey } from '../api/client';
import type { InventoryRecord, Page, Warehouse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { secOfDay } from '../components/format';
import { Empty, ErrorState, QueryState } from '../components/states';

export default function InventoryPage() {
  const { client, hasRole } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const warehouseFilter = params.get('warehouse') ?? '';
  const skuFilter = params.get('sku') ?? '';
  const filter = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  };
  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => client.get<Page<Warehouse>>('/warehouses?limit=100'),
  });
  const inventory = useQuery({
    queryKey: ['inventory', warehouseFilter, skuFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: '100' });
      if (warehouseFilter) query.set('warehouseId', warehouseFilter);
      if (skuFilter) query.set('sku', skuFilter);
      return client.get<Page<InventoryRecord>>(`/inventory?${query.toString()}`);
    },
  });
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
      <p className="page-description">
        Know what you hold, what is committed, and what is ready for the next order.
      </p>
      <div className="notice inventory-guide">
        <strong>On hand</strong> is total physical stock. <strong>Reserved</strong> is held for
        orders. <strong>Available</strong> is on hand minus reserved.
      </div>
      <div className="form-inline card">
        <label>
          Filter warehouse
          <select value={warehouseFilter} onChange={(e) => filter('warehouse', e.target.value)}>
            <option value="">All warehouses</option>
            {(warehouses.data?.items ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filter SKU
          <input
            value={skuFilter}
            placeholder="Exact SKU"
            onChange={(e) => filter('sku', e.target.value.trim().toUpperCase())}
          />
        </label>
        {warehouseFilter || skuFilter ? (
          <button type="button" onClick={() => setParams({})}>
            Clear filters
          </button>
        ) : null}
        <span className="spacer" />
        <span className="muted">Filters stay in the page URL</span>
      </div>
      {inventory.data ? (
        <div className="inventory-summary">
          {(['onHand', 'reserved', 'available'] as const).map((key, i) => (
            <div className="tile" key={key}>
              <div className="label">
                {['Shown stock · on hand', 'Shown stock · reserved', 'Shown stock · available'][i]}
              </div>
              <div className="value">
                {inventory.data.items.reduce((n, item) => n + item[key], 0).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <h2>Warehouses</h2>
      <QueryState
        query={warehouses}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No warehouses yet." />}
      >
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
      <QueryState
        query={inventory}
        isEmpty={(d) => d.items.length === 0}
        empty={<Empty title="No stock recorded yet." />}
      >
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
              <select
                required
                value={form.warehouseId}
                onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}
              >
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
              <input
                required
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
              />
            </label>
            <label>
              Change
              <input
                type="number"
                required
                value={form.delta}
                onChange={(e) => setForm({ ...form, delta: Number(e.target.value) })}
              />
            </label>
            <label>
              Reason
              <select
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              >
                <option>RECEIPT</option>
                <option>COUNT_CORRECTION</option>
                <option>DAMAGE</option>
                <option>RETURN</option>
              </select>
            </label>
            <button
              className="primary"
              type="submit"
              disabled={adjust.isPending || form.delta === 0}
            >
              Save
            </button>
          </form>
          {adjust.error ? <ErrorState error={adjust.error} /> : null}
          {adjust.isSuccess ? (
            <div className="notice" role="status">
              Adjustment recorded.
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
