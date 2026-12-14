import type { ImportOrdersResponse } from '@optiflow/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { BackLink } from '../components/BackLink';
import { ErrorState } from '../components/states';

const COLUMNS = [
  { key: 'externalRef', label: 'Order reference', required: true },
  { key: 'nodeId', label: 'Destination node' },
  { key: 'lat', label: 'Latitude' },
  { key: 'lng', label: 'Longitude' },
  { key: 'sku', label: 'SKU', required: true },
  { key: 'quantity', label: 'Quantity', required: true },
  { key: 'earliest', label: 'Deliver from', required: true },
  { key: 'latest', label: 'Deliver by', required: true },
  { key: 'priority', label: 'Priority' },
  { key: 'serviceDurationSec', label: 'Service seconds' },
] as const;

type OrderSheetRow = Record<(typeof COLUMNS)[number]['key'], string>;
const EMPTY_ROW = (): OrderSheetRow => ({
  externalRef: '',
  nodeId: '',
  lat: '',
  lng: '',
  sku: '',
  quantity: '1',
  earliest: '',
  latest: '',
  priority: '5',
  serviceDurationSec: '300',
});
const SAMPLE = (): OrderSheetRow => ({
  externalRef: 'ORD-1001',
  nodeId: 'g3_4',
  lat: '',
  lng: '',
  sku: 'PARCEL',
  quantity: '2',
  earliest: '2026-12-15T09:00:00Z',
  latest: '2026-12-15T13:00:00Z',
  priority: '5',
  serviceDurationSec: '300',
});

/** Small RFC 4180-style parser for CSV exports with quoted commas and escaped quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  row.push(cell.trim());
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

function headerKey(header: string): string {
  const normalized = header
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  const aliases: Record<string, string> = {
    orderid: 'externalRef',
    orderreference: 'externalRef',
    externalref: 'externalRef',
    node: 'nodeId',
    nodeid: 'nodeId',
    destinationnode: 'nodeId',
    latitude: 'lat',
    lat: 'lat',
    longitude: 'lng',
    lon: 'lng',
    lng: 'lng',
    productsku: 'sku',
    sku: 'sku',
    quantity: 'quantity',
    qty: 'quantity',
    earliest: 'earliest',
    deliverfrom: 'earliest',
    deliveryearliest: 'earliest',
    latest: 'latest',
    deliverby: 'latest',
    deliveryby: 'latest',
    deliverto: 'latest',
    deliverylatest: 'latest',
    priority: 'priority',
    servicedurationsec: 'serviceDurationSec',
  };
  return aliases[normalized] ?? normalized;
}

/** Convert a CSV template/export into the API order payloads. */
export function parseOrdersCsv(text: string): unknown[] {
  const parsed = parseCsv(text);
  if (parsed.length < 2) return [];
  const headers = parsed[0]!.map(headerKey);
  return parsed.slice(1).map((cells) => {
    const row = Object.fromEntries(headers.map((key, index) => [key, cells[index] ?? '']));
    const num = (value: string | undefined) =>
      value === undefined || value === '' ? undefined : Number(value);
    const location =
      row.lat !== '' && row.lng !== '' ? { lat: num(row.lat), lng: num(row.lng) } : undefined;
    return {
      externalRef: row.externalRef,
      destination: row.nodeId ? { nodeId: row.nodeId } : location ? { location } : {},
      items: [{ sku: row.sku, quantity: num(row.quantity) }],
      window: { earliest: row.earliest, latest: row.latest, hard: true },
      ...(row.priority ? { priority: num(row.priority) } : {}),
      ...(row.serviceDurationSec ? { serviceDurationSec: num(row.serviceDurationSec) } : {}),
    };
  });
}

function rowsFromCsv(text: string): OrderSheetRow[] {
  const parsed = parseCsv(text);
  if (parsed.length < 2) throw new Error('The file needs a header row and at least one order.');
  const headers = parsed[0]!.map(headerKey);
  const allowed = new Set(COLUMNS.map(({ key }) => key));
  const hasRef = headers.includes('externalRef');
  if (!hasRef)
    throw new Error('Could not find an order reference column. Use the OptiFlow template headers.');
  return parsed
    .slice(1)
    .map((cells) => {
      const row = EMPTY_ROW();
      headers.forEach((key, index) => {
        if (allowed.has(key as keyof OrderSheetRow))
          row[key as keyof OrderSheetRow] = cells[index] ?? '';
      });
      return row;
    })
    .filter((row) => Object.values(row).some(Boolean));
}

function toCsv(rows: OrderSheetRow[]): string {
  const escape = (value: string) =>
    /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return [
    COLUMNS.map(({ key }) => key).join(','),
    ...rows.map((row) => COLUMNS.map(({ key }) => escape(row[key])).join(',')),
  ].join('\r\n');
}

export default function OrderImportPage() {
  const { client } = useAuth();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<OrderSheetRow[]>([SAMPLE()]);
  const [fileName, setFileName] = useState('');
  const [fileError, setFileError] = useState('');
  const payload = parseOrdersCsv(toCsv(rows));
  const mutation = useMutation({
    mutationFn: () => client.post<ImportOrdersResponse>('/orders/import', { rows: payload }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders'] }),
  });
  const result = mutation.data;

  const updateCell = (index: number, key: keyof OrderSheetRow, value: string) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
    mutation.reset();
  };
  const uploadFile = async (file?: File) => {
    if (!file) return;
    setFileError('');
    mutation.reset();
    try {
      const imported = rowsFromCsv(await file.text());
      setRows(imported);
      setFileName(file.name);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Could not read this file.');
    }
  };
  const downloadTemplate = () => {
    const blob = new Blob([toCsv([EMPTY_ROW()])], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'optiflow-orders-template.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <BackLink to="/orders" label="Back to orders" />
      <h1>Import orders</h1>
      <p className="page-description">
        Upload an OptiFlow CSV or enter orders in the sheet. Fill in the required columns, then
        import the rows. Use the template to match the column names and accepted date format.
      </p>
      <div className="order-sheet-toolbar">
        <div className="row">
          <button type="button" onClick={() => inputRef.current?.click()}>
            Upload CSV file
          </button>
          <button type="button" onClick={downloadTemplate}>
            Download template
          </button>
          <button
            type="button"
            onClick={() => {
              setRows((current) => [...current, EMPTY_ROW()]);
              mutation.reset();
            }}
          >
            Add row
          </button>
          <input
            ref={inputRef}
            className="visually-hidden"
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload orders CSV"
            onChange={(event) => {
              void uploadFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
        <span className="muted" role="status">
          {fileName
            ? `Loaded ${fileName} · ${rows.length} rows`
            : `${rows.length} order row${rows.length === 1 ? '' : 's'}`}
        </span>
      </div>
      {fileError ? (
        <p className="sheet-error" role="alert">
          {fileError}
        </p>
      ) : null}
      <div
        className="order-sheet-wrap"
        role="region"
        aria-label="Editable order spreadsheet"
        tabIndex={0}
      >
        <table className="order-sheet">
          <thead>
            <tr>
              <th aria-label="Row number">#</th>
              {COLUMNS.map((column) => (
                <th key={column.key}>
                  {column.label}
                  {'required' in column && column.required ? (
                    <span aria-hidden="true"> *</span>
                  ) : null}
                </th>
              ))}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <th scope="row">{index + 1}</th>
                {COLUMNS.map(({ key, label }) => (
                  <td key={key}>
                    <input
                      aria-label={`Row ${index + 1} ${label}`}
                      value={row[key]}
                      onChange={(event) => updateCell(index, key, event.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button
                    className="text-button"
                    type="button"
                    aria-label={`Remove row ${index + 1}`}
                    disabled={rows.length === 1}
                    onClick={() => {
                      setRows((current) => current.filter((_, i) => i !== index));
                      mutation.reset();
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sheet-help">
        Required: order reference, destination node or latitude and longitude, SKU, quantity, and
        delivery window. Coordinates can be used instead of a node.
      </p>
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <button
          type="button"
          className="primary"
          disabled={rows.length === 0 || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending
            ? 'Importing…'
            : `Import ${rows.length} row${rows.length === 1 ? '' : 's'}`}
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
                {result.errors.map((error) => (
                  <tr key={error.row}>
                    <td>{error.row + 2}</td>
                    <td>{error.externalRef ?? '—'}</td>
                    <td>
                      {error.issues
                        .map((issue) => `${issue.path ? `${issue.path}: ` : ''}${issue.message}`)
                        .join('; ')}
                    </td>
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
