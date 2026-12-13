import { greedyAssignment, hungarian } from '../assignment/hungarian.js';
import { Graph } from '../graph/graph.js';
import { aStar, dijkstra } from '../graph/shortest-path.js';
import { greedyKnapsack, knapsack01 } from '../packing/knapsack.js';
import { heldKarp, HELD_KARP_MAX_STOPS, nearestNeighborTour, tourCost, twoOptTour } from '../routing/tsp.js';
import { kmpSearch, naiveSearch, rabinKarpSearch } from '../search/string-search.js';
import { createRng } from '../structures/prng.js';
import type { BenchmarkCase } from './runner.js';
import { randomGraph, randomMatrix } from './generators.js';

/**
 * Builds benchmark cases for one problem family. Every algorithm in a family runs on the same
 * generated input (same seed, size and units), so results are directly comparable.
 */
export function buildBenchmarkCases(
  family: string,
  algorithms: readonly string[],
  size: number,
  seed: number,
): BenchmarkCase[] {
  const rng = createRng(seed);
  switch (family) {
    case 'shortest-path': {
      const { nodes, edges } = randomGraph(rng, size, size * 4);
      const graph = Graph.build(nodes, edges);
      const queries = Array.from({ length: 20 }, () => [rng.int(0, size - 1), rng.int(0, size - 1)] as const);
      const fns = { dijkstra, astar: aStar } as const;
      return algorithms.map((a) => ({
        algorithm: a,
        run: () => {
          const fn = fns[a as keyof typeof fns];
          let total = 0;
          let expanded = 0;
          for (const [s, t] of queries) {
            const r = fn(graph, s, t, { weight: 'distance' });
            if (r.status === 'FOUND') total += r.distanceM;
            expanded += r.expandedNodes;
          }
          return { objective: total, feasible: true, counters: { expandedNodes: expanded, queries: queries.length } };
        },
      }));
    }
    case 'routing': {
      const n = size + 1; // depot + stops
      const pts = Array.from({ length: n }, () => [rng.next() * 10_000, rng.next() * 10_000] as const);
      // Directed costs: Euclidean plus a direction-dependent surcharge.
      const skew = randomMatrix(rng, n, n, 500);
      const cost = (i: number, j: number) =>
        i === j ? 0 : Math.hypot(pts[i]![0] - pts[j]![0], pts[i]![1] - pts[j]![1]) + skew[i]![j]!;
      return algorithms.map((a) => ({
        algorithm: a,
        run: () => {
          if (a === 'held-karp') {
            if (size > HELD_KARP_MAX_STOPS) throw new RangeError(`held-karp supports ≤ ${HELD_KARP_MAX_STOPS} stops`);
            return { objective: heldKarp(n, cost).cost, feasible: true };
          }
          const nn = nearestNeighborTour(n, cost);
          if (a === 'nearest-neighbor') return { objective: tourCost(nn, cost), feasible: true };
          const improved = twoOptTour(nn, cost);
          return {
            objective: improved.cost,
            feasible: true,
            counters: { passes: improved.passes, improvements: improved.improvements },
          };
        },
      }));
    }
    case 'assignment': {
      const matrix = randomMatrix(rng, size, size, 1000, 0.05);
      return algorithms.map((a) => ({
        algorithm: a,
        run: () => {
          const r = a === 'hungarian' ? hungarian(matrix) : greedyAssignment(matrix);
          return { objective: r.cost, feasible: true, counters: { unassigned: r.unassignedRows.length } };
        },
      }));
    }
    case 'knapsack': {
      const items = Array.from({ length: size }, () => ({ weight: rng.int(1, 100), value: rng.int(1, 100) }));
      const capacity = Math.floor(size * 25);
      return algorithms.map((a) => ({
        algorithm: a,
        run: () => {
          const r = a === 'knapsack-dp' ? knapsack01(items, capacity) : greedyKnapsack(items, capacity);
          return { objective: r.value, feasible: r.weight <= capacity };
        },
      }));
    }
    case 'string-search': {
      const text = Array.from({ length: size * 100 }, () => 'acgt'[rng.int(0, 3)]).join('');
      const pattern = text.slice(Math.floor(text.length / 2), Math.floor(text.length / 2) + 12);
      const fns = { kmp: kmpSearch, 'rabin-karp': rabinKarpSearch, naive: naiveSearch } as const;
      return algorithms.map((a) => ({
        algorithm: a,
        run: () => {
          const matches = fns[a as keyof typeof fns](text, pattern);
          return { objective: matches.length, feasible: true };
        },
      }));
    }
    default:
      throw new RangeError(`Unknown benchmark family ${family}`);
  }
}
