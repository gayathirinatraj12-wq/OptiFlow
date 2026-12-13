import type { ImportOrdersResponse } from '@optiflow/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { ErrorState } from '../components/states';

const SAMPLE = `externalRef,nodeId,sku,quantity,earliest,latest,priority,serviceDurationSec
ORD-1001,g3_4,PARCEL,2,2026-12-15T09:00:00Z,2026-12-15T13:00:00Z,5,300`;

/** Parses CSV rows into order objects; malformed rows are still sent so the API reports them. */
export function parseOrdersCsv(text: string): unknown[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0]!.split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(',').map((c) => c.trim());
    const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
    const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));
    return {
      externalRef: row.externalRef,
      destination: row.nodeId ? { nodeId: row.nodeId } : row.lat ? { location: { lat: num(row.lat), lng: num(row.lng) } } : {},
      items: [{ sku: row.sku, quantity: num(row.quantity) }],
      window: { earliest: row.earliest, latest: row.latest, hard: row.hard ? row.hard !== 'false' : true },
      ...(row.priority ? { priority: num(row.priority) } : {}),
      ...(row.serviceDurationSec ? { serviceDurationSec: num(row.serviceDurationSec) } : {}),
    };
  });
}

export default function OrderImportPage() {
  const { client } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState(SAMPLE);
  const rows = parseOrdersCsv(text);
  const mutation = useMutation({
    mutationFn: () => client.post<ImportOrdersResponse>('/orders/import', { rows }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders'] }),
  });
  const result = mutation.data;

  return (
    <>
      <h1>Import orders</h1>
      <p className="muted">
        Paste CSV with a header row. Each row is validated on its own; rows with an existing reference are counted as
        duplicates and left unchanged.
      </p>
      <label>
        CSV
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </label>
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <button type="button" className="primary" disabled={rows.length === 0 || mutation.isPending} onClick={() => mutation.mutate()}>
          Import {rows.length} row{rows.length === 1 ? '' : 's'}
        </button>
      </div>
      {mutation.error ? <ErrorState error={mutation.error} /> : null}
      {result ? (
        <div className="card" style={{ marginTop: '1rem' }} role="status">
          <strong>
            {result.created} created · {result.duplicates} duplicates · {result.failed} failed
          </strong>
          {result.errors.length > 0 ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Reference</th>
                  <th>Problems</th>
                </tr>
              </thead>
              <tbody>
                {result.errors.map((e) => (
                  <tr key={e.row}>
                    <td>{e.row + 2}</td>
                    <td>{e.externalRef ?? '—'}</td>
                    <td>{e.issues.map((i) => `${i.path ? `${i.path}: ` : ''}${i.message}`).join('; ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
