import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { randomGraph } from '../benchmarks/generators.js';
import { createRng } from '../structures/prng.js';
import { Graph, GraphValidationError } from './graph.js';
import { aStar, dijkstra, dijkstraTree } from './shortest-path.js';
import { bfsReachable, findCycle, floydWarshall, graphAdjacency } from './traversal.js';

const close = (a: number, b: number) =>
  (a === Infinity && b === Infinity) || Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));

/** Tiny hand-made graph: a → b → d is cheaper than a → c → d; a → d is a closed shortcut. */
function diamond() {
  return Graph.build(
    [
      { id: 'a', lat: 0, lng: 0 },
      { id: 'b', lat: 0, lng: 0.01 },
      { id: 'c', lat: 0.01, lng: 0 },
      { id: 'd', lat: 0.01, lng: 0.01 },
      { id: 'e', lat: 0.5, lng: 0.5 },
    ],
    [
      { from: 'a', to: 'b', distanceM: 1200, travelSec: 100 },
      { from: 'b', to: 'd', distanceM: 1200, travelSec: 100 },
      { from: 'a', to: 'c', distanceM: 1300, travelSec: 60 },
      { from: 'c', to: 'd', distanceM: 1300, travelSec: 60, restrictions: ['NO_TRUCKS'] },
      { from: 'a', to: 'd', distanceM: 1, travelSec: 1, disabled: true },
    ],
  );
}

describe('Graph.build (FR-05)', () => {
  it('rejects negative/non-finite weights, dangling edges and duplicate nodes', () => {
    const nodes = [
      { id: 'a', lat: 0, lng: 0 },
      { id: 'a', lat: 0, lng: 0 },
    ];
    try {
      Graph.build(nodes, [
        { from: 'a', to: 'zz', distanceM: 1, travelSec: 1 },
        { from: 'a', to: 'a', distanceM: -1, travelSec: Number.NaN },
      ]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(GraphValidationError);
      const codes = (e as GraphValidationError).issues.map((i) => i.code).sort();
      expect(codes).toEqual(['DANGLING_EDGE', 'DUPLICATE_NODE', 'INVALID_WEIGHT', 'INVALID_WEIGHT']);
    }
  });

  it('stores out-edges contiguously (CSR)', () => {
    const g = diamond();
    const a = g.indexOf('a')!;
    expect(g.offsets[a + 1]! - g.offsets[a]!).toBe(3);
    expect(g.edgeCount).toBe(5);
  });
});

describe('shortest paths (FR-06)', () => {
  it('finds the cheapest path by distance and by time, skipping closed edges', () => {
    const g = diamond();
    const [a, d] = [g.indexOf('a')!, g.indexOf('d')!];
    const byDist = dijkstra(g, a, d, { weight: 'distance' });
    expect(byDist.status).toBe('FOUND');
    expect(byDist.nodes.map((i) => g.nodeIds[i])).toEqual(['a', 'b', 'd']);
    expect(byDist.distanceM).toBe(2400);
    expect(byDist.durationSec).toBe(200);
    const byTime = dijkstra(g, a, d, { weight: 'time' });
    expect(byTime.nodes.map((i) => g.nodeIds[i])).toEqual(['a', 'c', 'd']);
    expect(byTime.durationSec).toBe(120);
  });

  it('respects restriction avoidance', () => {
    const g = diamond();
    const r = dijkstra(g, g.indexOf('a')!, g.indexOf('d')!, {
      weight: 'time',
      filter: { avoid: ['NO_TRUCKS'] },
    });
    expect(r.nodes.map((i) => g.nodeIds[i])).toEqual(['a', 'b', 'd']);
  });

  it('returns UNREACHABLE for disconnected targets', () => {
    const g = diamond();
    for (const fn of [dijkstra, aStar]) {
      const r = fn(g, g.indexOf('a')!, g.indexOf('e')!);
      expect(r.status).toBe('UNREACHABLE');
      expect(r.nodes).toEqual([]);
    }
  });

  it('AC-06: Dijkstra, A* and Floyd–Warshall agree on optimal cost (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 2, max: 40 }),
        fc.constantFrom<'distance' | 'time'>('distance', 'time'),
        (seed, n, weight) => {
          const rng = createRng(seed);
          const { nodes, edges } = randomGraph(rng, n, n * 3, {
            restrictedShare: 0.1,
            disabledShare: 0.1,
          });
          const g = Graph.build(nodes, edges);
          const filter = { avoid: ['NO_TRUCKS'] };
          const fw = floydWarshall(g, weight, filter);
          for (let k = 0; k < 5; k++) {
            const s = rng.int(0, n - 1);
            const t = rng.int(0, n - 1);
            const dj = dijkstra(g, s, t, { weight, filter });
            const as = aStar(g, s, t, { weight, filter });
            const dCost = weight === 'distance' ? dj.distanceM : dj.durationSec;
            const aCost = weight === 'distance' ? as.distanceM : as.durationSec;
            expect(close(dCost, fw[s * n + t]!)).toBe(true);
            expect(close(aCost, fw[s * n + t]!)).toBe(true);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it('AC-07: closed and restricted edges never appear in a returned path (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (seed) => {
        const rng = createRng(seed);
        const { nodes, edges } = randomGraph(rng, 30, 120, {
          restrictedShare: 0.2,
          disabledShare: 0.2,
        });
        const g = Graph.build(nodes, edges);
        for (const fn of [dijkstra, aStar]) {
          const r = fn(g, rng.int(0, 29), rng.int(0, 29), {
            weight: 'time',
            filter: { avoid: ['NO_TRUCKS'] },
          });
          for (const e of r.edges) {
            expect(g.disabled[e]).toBe(0);
            expect(g.restrictions[e]?.includes('NO_TRUCKS') ?? false).toBe(false);
          }
          // Path is contiguous.
          for (let i = 0; i < r.edges.length; i++) {
            expect(g.edgeFrom[r.edges[i]!]).toBe(r.nodes[i]);
            expect(g.edgeTo[r.edges[i]!]).toBe(r.nodes[i + 1]);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it('A* expands no more nodes than Dijkstra on a geometric graph', () => {
    const rng = createRng(99);
    const { nodes, edges } = randomGraph(rng, 2000, 8000);
    const g = Graph.build(nodes, edges);
    let dj = 0;
    let as = 0;
    for (let k = 0; k < 20; k++) {
      const s = rng.int(0, 1999);
      const t = rng.int(0, 1999);
      dj += dijkstra(g, s, t, { weight: 'distance' }).expandedNodes;
      as += aStar(g, s, t, { weight: 'distance' }).expandedNodes;
    }
    expect(as).toBeLessThanOrEqual(dj);
  });

  it('tree search with targets stops once all targets are settled', () => {
    const rng = createRng(5);
    const { nodes, edges } = randomGraph(rng, 500, 2000);
    const g = Graph.build(nodes, edges);
    const full = dijkstraTree(g, 0);
    const partial = dijkstraTree(g, 0, { targets: [1] });
    expect(partial.expandedNodes).toBeLessThanOrEqual(full.expandedNodes);
    expect(partial.cost[1]).toBe(full.cost[1]);
  });
});

describe('traversal', () => {
  it('BFS reachability matches finite Dijkstra distances', () => {
    const rng = createRng(11);
    const { nodes, edges } = randomGraph(rng, 60, 90, { disabledShare: 0.3 });
    const g = Graph.build(nodes, edges);
    const seen = bfsReachable(g, 0);
    const tree = dijkstraTree(g, 0);
    for (let v = 0; v < g.nodeCount; v++) {
      expect(seen[v] === 1).toBe(Number.isFinite(tree.cost[v]!));
    }
  });

  it('findCycle returns a real cycle or null for a DAG', () => {
    expect(findCycle([[1], [2], []])).toBeNull();
    const cycle = findCycle([[1], [2], [0], []])!;
    expect(cycle[0]).toBe(cycle[cycle.length - 1]);
    const adj = [[1], [2], [0], []];
    for (let i = 0; i + 1 < cycle.length; i++) {
      expect(adj[cycle[i]!]).toContain(cycle[i + 1]);
    }
    expect(findCycle(graphAdjacency(diamond()))).toBeNull();
  });
});
