import type { EdgeFilter, Graph } from '../graph/graph.js';
import { dijkstraTree } from '../graph/shortest-path.js';

/**
 * Directed shortest-path cost matrix between `points` (graph node indices) (PRD FR-07).
 * Paths minimise travel time; `dist` holds the distance of the same paths. Unreachable pairs
 * are Infinity. Row-major: cell (i, j) is `i * size + j`.
 */
export interface CostMatrix {
  size: number;
  points: readonly number[];
  time: Float64Array;
  dist: Float64Array;
}

/**
 * One Dijkstra per distinct source node, each stopping once every target is settled:
 * O(k · (V + E) log V) for k distinct points, far cheaper than all-pairs on the full graph.
 */
export function buildCostMatrix(
  graph: Graph,
  points: readonly number[],
  filter?: EdgeFilter,
): CostMatrix {
  const size = points.length;
  const time = new Float64Array(size * size).fill(Infinity);
  const dist = new Float64Array(size * size).fill(Infinity);
  const distinct = [...new Set(points)];
  const rowsByNode = new Map<number, number[]>();
  points.forEach((p, i) => {
    const rows = rowsByNode.get(p);
    if (rows) rows.push(i);
    else rowsByNode.set(p, [i]);
  });
  for (const source of distinct) {
    const tree = dijkstraTree(graph, source, { weight: 'time', filter, targets: distinct });
    for (const i of rowsByNode.get(source)!) {
      for (let j = 0; j < size; j++) {
        const target = points[j]!;
        time[i * size + j] = tree.cost[target]!;
        dist[i * size + j] = tree.other[target]!;
      }
    }
  }
  return { size, points, time, dist };
}
