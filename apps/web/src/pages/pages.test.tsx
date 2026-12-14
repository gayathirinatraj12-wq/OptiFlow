import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Plan } from '../api/types';
import { loggedInClient, renderWithProviders } from '../test/utils';
import { parseOrdersCsv } from './OrderImportPage';
import OrdersPage from './OrdersPage';
import PlanDetailPage from './PlanDetailPage';
import GraphPage from './GraphPage';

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
  baseline: {
    status: 'FEASIBLE',
    algorithm: 'nearest-neighbor+first-fit',
    objective: objective(100_000, 9),
    unserved: [],
    routes: 0,
    metrics: {},
    solution: { routes: [] },
  },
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
  if (url.includes('/graphs/'))
    return { status: 200, body: { id: 'g', version: 3, nodes: [], edges: [] } };
  if (url.includes('/orders')) return { status: 200, body: { items: [], nextCursor: null } };
  return { status: 404, body: {} };
};

describe('GraphPage guidance', () => {
  it('explains city names and offers an actual sample route from the imported network', async () => {
    const { client, calls } = await loggedInClient('DISPATCHER', (url) => {
      if (url.endsWith('/graphs'))
        return {
          status: 200,
          body: [
            {
              id: 'g1',
              version: 1,
              active: true,
              name: 'Synthetic network',
              nodeCount: 2,
              edgeCount: 1,
              createdAt: '2026-12-15T00:00:00Z',
            },
          ],
        };
      if (url.endsWith('/graphs/g1'))
        return {
          status: 200,
          body: {
            id: 'g1',
            version: 1,
            nodes: [
              { id: 'g0_0', lat: 0, lng: 0 },
              { id: 'g0_1', lat: 0, lng: 0.01 },
            ],
            edges: [{ from: 'g0_0', to: 'g0_1', distanceM: 1200, travelSec: 120 }],
          },
        };
      if (url.endsWith('/routes/shortest'))
        return {
          status: 200,
          body: {
            status: 'FOUND',
            graphVersion: 1,
            nodes: ['g0_0', 'g0_1'],
            distanceM: 1200,
            durationSec: 120,
            algorithm: 'dijkstra',
            expandedNodes: 2,
            elapsedMs: 1,
            cached: false,
          },
        };
      return { status: 404, body: {} };
    });
    renderWithProviders(<GraphPage />, { client, path: '/graph', route: '/graph' });
    const sample = await screen.findByRole('button', { name: /Try a sample route/ });
    fireEvent.change(screen.getByLabelText('From node'), { target: { value: 'chennai' } });
    fireEvent.change(screen.getByLabelText('To node'), { target: { value: 'delhi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find route' }));
    expect(screen.getByRole('alert').textContent).toContain('City names such as Chennai and Delhi');
    expect(calls.some((call) => call.url.includes('/routes/shortest'))).toBe(false);
    fireEvent.click(sample);
    expect((screen.getByLabelText('From node') as HTMLInputElement).value).toBe('g0_0');
    expect((screen.getByLabelText('To node') as HTMLInputElement).value).toBe('g0_1');
    fireEvent.click(screen.getByRole('button', { name: 'Find route' }));
    await screen.findByText('1.2 km');
    const sent = calls.find((call) => call.url.endsWith('/routes/shortest'))!;
    expect(JSON.parse(String(sent.init.body))).toMatchObject({
      from: 'g0_0',
      to: 'g0_1',
      graphId: 'g1',
    });
  });
});

describe('PlanDetailPage', () => {
  it('shows baseline comparison, explained unserved orders, and approval for dispatchers', async () => {
    const { client } = await loggedInClient('DISPATCHER', api);
    renderWithProviders(<PlanDetailPage />, {
      client,
      path: '/plans/:id',
      route: `/plans/${plan.id}`,
    });
    await waitFor(() => expect(screen.getByText('Baseline vs optimized')).toBeTruthy());
    const distanceRow = screen
      .getAllByText('Distance')
      .find((el) => el.tagName === 'TD')!
      .closest('tr')!;
    expect(distanceRow.textContent).toMatch(/100\.0 km.*80\.0 km.*-20\.0%/); // baseline, optimized, change
    expect(screen.getByText('No road route to the destination')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeTruthy();
    expect(screen.getByText('Passed')).toBeTruthy();
  });

  it('hides approval controls from analysts', async () => {
    const { client } = await loggedInClient('ANALYST', api);
    renderWithProviders(<PlanDetailPage />, {
      client,
      path: '/plans/:id',
      route: `/plans/${plan.id}`,
    });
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
