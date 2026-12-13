/** Display helpers. Missing values render as an explicit em dash, never as 0. */
export const dash = '—';

export const km = (m: number | null | undefined) => (m == null ? dash : `${(m / 1000).toFixed(1)} km`);
export const kg = (g: number | null | undefined) => (g == null ? dash : `${(g / 1000).toFixed(1)} kg`);
export const pct = (x: number | null | undefined) => (x == null ? dash : `${(x * 100).toFixed(1)}%`);
export const money = (minor: number | null | undefined) => (minor == null ? dash : (minor / 100).toFixed(2));
export const minutes = (sec: number | null | undefined) => (sec == null ? dash : `${Math.round(sec / 60)} min`);
export const ms = (x: number | null | undefined) => (x == null ? dash : `${x.toFixed(x < 10 ? 2 : 0)} ms`);

export function time(value: string | number | null | undefined) {
  if (value == null) return dash;
  const d = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
  return d.toISOString().slice(11, 16) + ' UTC';
}

export function dateTime(value: string | null | undefined) {
  if (!value) return dash;
  return new Date(value).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export const secOfDay = (s: number) =>
  `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;

/** Short, stable label for an id. */
export const shortId = (id: string | null | undefined) => (id ? `…${id.slice(-6)}` : dash);

/** Plain-language labels for reason codes shown in the unserved panel. */
export const reasonLabel: Record<string, string> = {
  UNREACHABLE: 'No road route to the destination',
  CAPACITY: 'Too heavy or bulky for any vehicle',
  WINDOW: 'Delivery window cannot be met',
  SHIFT: 'Cannot be done within driver shifts',
  NO_ELIGIBLE_VEHICLE: 'No vehicle at the reserving warehouse',
  EQUIPMENT: 'No vehicle has the required equipment',
  NO_STOCK: 'Stock not reserved',
  DEPENDENCY_CYCLE: 'Circular dependency between orders',
  DEPENDENCY_UNSERVED: 'A required earlier order cannot be served',
  DEPENDENCY_ORDER: 'Dependency order violated',
  INSUFFICIENT_FLEET: 'Fleet is full; could be served with more capacity',
  TIMEOUT: 'Planning time limit reached',
};
