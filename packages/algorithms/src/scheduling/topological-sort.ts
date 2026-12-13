import { MinHeap } from '../structures/min-heap.js';
import { findCycle } from '../graph/traversal.js';

export type TopoResult =
  | { ok: true; order: number[] }
  | { ok: false; cycle: number[]; order: number[] };

/**
 * Kahn's algorithm, O((V + E) log V) with a priority queue (O(V + E) with a FIFO).
 * `adjacency[u]` lists v such that u must come before v. Among ready nodes the one with the
 * highest `priority` (then lowest index) goes first, so dependency order is respected while
 * urgent work is scheduled early. On a cycle, returns the cycle (AC-15) and the partial order.
 */
export function topologicalSort(
  adjacency: readonly (readonly number[])[],
  priority?: (node: number) => number,
): TopoResult {
  const n = adjacency.length;
  const indegree = new Int32Array(n);
  for (const targets of adjacency) for (const v of targets) indegree[v] = indegree[v]! + 1;
  const ready = new MinHeap<number>();
  const key = (u: number) => -(priority?.(u) ?? 0);
  for (let u = 0; u < n; u++) if (indegree[u] === 0) ready.push(key(u), u);
  const order: number[] = [];
  while (!ready.isEmpty()) {
    const u = ready.pop()!.value;
    order.push(u);
    for (const v of adjacency[u]!) {
      indegree[v] = indegree[v]! - 1;
      if (indegree[v] === 0) ready.push(key(v), v);
    }
  }
  if (order.length === n) return { ok: true, order };
  // Every node left has positive in-degree, so the residual graph contains a cycle.
  const placed = new Uint8Array(n);
  for (const u of order) placed[u] = 1;
  const residual = adjacency.map((targets, u) =>
    placed[u] === 1 ? [] : targets.filter((v) => placed[v] === 0),
  );
  return { ok: false, cycle: findCycle(residual) ?? [], order };
}
