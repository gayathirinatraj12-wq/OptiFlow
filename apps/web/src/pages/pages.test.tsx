import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Plan } from '../api/types';
import { loggedInClient, renderWithProviders } from '../test/utils';
import { parseOrdersCsv } from './OrderImportPage';
import OrdersPage from './OrdersPage';
import PlanDetailPage from './PlanDetailPage';

// Leaflet needs a real layout engine; the map's table alternative is covered elsewhere.
vi.mock('../components/RouteMap', () => ({ RouteMap: () => <div>map</div> }));

const objective = (distanceM: number, unservedPriority = 0) => ({
  unservedPriority,
  distanceM,
  operatingCostMinor: 1000,
  latenessSec: 0,
  weightedScore: distanceM / 1e5,
});

const plan: Plan = {
  id: 'p'.repeat(24),
  status: 'CANDIDATE',
  algorithm: 'insertion+hungarian+2opt+relocate',
  algorithmVersion: '0.1.0',
  objective: objective(80_000, 4),
  candidate: { routes: [], unserved: [{ orderId: 'o'.repeat(24), reason: 'UNREACHABLE' }] },
  baseline: { status: 'FEASIBLE', algorithm: 'nearest-neighbor+first-fit', objective: objective(100_000, 9), unserved: [], routes: 0, metrics: {}, solution: { routes: [] } },
  violations: [],
  unserved: [{ orderId: 'o'.repeat(24), reason: 'UNREACHABLE' }],
  warnings: [],
  metrics: { elapsedMs: 42, solveStatus: 'FEASIBLE' },
  validation: { passed: true, violations: 0, checkedAt: '2026-12-15T00:00:00Z' },
  snapshotRefs: { graphId: 'g'.repeat(24), graphVersion: 3 },
  error: null,
  version: 2,
  createdAt: '2026-12-15T00:00:00Z',
};

const api = (url: string) => {
  if (url.includes('/plans/')) return { status: 200, body: plan };
  if (url.includes('/graphs/')) return { status: 200, body: { id: 'g', version: 3, nodes: [], edges: [] } };
  if (url.includes('/orders')) return { status: 200, body: { items: [], nextCursor: null } };
  return { status: 404, body: {} };
};

describe('PlanDetailPage', () => {
  it('shows baseline comparison, explained unserved orders, and approval for dispatchers', async () => {
    const { client } = await loggedInClient('DISPATCHER', api);
    renderWithProviders(<PlanDetailPage />, { client, path: '/plans/:id', route: `/plans/${plan.id}` });
    await waitFor(() => expect(screen.getByText('Baseline vs optimized')).toBeTruthy());
    const distanceRow = screen.getAllByText('Distance').find((el) => el.tagName === 'TD')!.closest('tr')!;
    expect(distanceRow.textContent).toMatch(/100\.0 km.*80\.0 km.*-20\.0%/); // baseline, optimized, change
    expect(screen.getByText('No road route to the destination')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeTruthy();
    expect(screen.getByText('Passed')).toBeTruthy();
  });

  it('hides approval controls from analysts', async () => {
    const { client } = await loggedInClient('ANALYST', api);
    renderWithProviders(<PlanDetailPage />, { client, path: '/plans/:id', route: `/plans/${plan.id}` });
    await waitFor(() => expect(screen.getByText('Baseline vs optimized')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Approve plan' })).toBeNull();
  });
});

describe('OrdersPage', () => {
  it('renders the empty state when no orders match', async () => {
    const { client } = await loggedInClient('DISPATCHER', api);
    renderWithProviders(<OrdersPage />, { client });
    await waitFor(() => expect(screen.getByText('No orders match these filters.')).toBeTruthy());
  });
});

describe('parseOrdersCsv', () => {
  it('maps header columns to order payloads', () => {
    const rows = parseOrdersCsv(
      'externalRef,nodeId,sku,quantity,earliest,latest,priority\nA-1,n5,SKU,2,2026-12-15T09:00:00Z,2026-12-15T12:00:00Z,7\n',
    );
    expect(rows).toEqual([
      {
        externalRef: 'A-1',
        destination: { nodeId: 'n5' },
        items: [{ sku: 'SKU', quantity: 2 }],
        window: { earliest: '2026-12-15T09:00:00Z', latest: '2026-12-15T12:00:00Z', hard: true },
        priority: 7,
      },
    ]);
    expect(parseOrdersCsv('only-a-header')).toEqual([]);
  });
});
