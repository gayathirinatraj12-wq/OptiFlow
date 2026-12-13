import type { EdgeFilter, Graph, WeightKind } from './graph.js';

/** Breadth-first reachability over usable edges: O(V + E). Returns a 0/1 mask. */
export function bfsReachable(graph: Graph, source: number, filter?: EdgeFilter): Uint8Array {
  const seen = new Uint8Array(graph.nodeCount);
  const queue = new Int32Array(graph.nodeCount);
  const ok = graph.usable(filter);
  let head = 0;
  let tail = 0;
  queue[tail++] = source;
  seen[source] = 1;
  while (head < tail) {
    const u = queue[head++]!;
    for (let e = graph.offsets[u]!; e < graph.offsets[u + 1]!; e++) {
      if (!ok(e)) continue;
      const v = graph.edgeTo[e]!;
      if (seen[v] === 0) {
        seen[v] = 1;
        queue[tail++] = v;
      }
    }
  }
  return seen;
}

/**
 * Finds one directed cycle with iterative three-colour DFS: O(V + E).
 * Returns the cycle as a node list whose first node is repeated at the end, or null.
 * Works on plain adjacency lists so it serves both road graphs and dependency graphs.
 */
export function findCycle(adjacency: readonly (readonly number[])[]): number[] | null {
  const n = adjacency.length;
  const colour = new Uint8Array(n); // 0 white, 1 grey (on stack), 2 black
  const parent = new Int32Array(n).fill(-1);
  const nextChild = new Int32Array(n);
  for (let root = 0; root < n; root++) {
    if (colour[root] !== 0) continue;
    const stack = [root];
    colour[root] = 1;
    while (stack.length > 0) {
      const u = stack[stack.length - 1]!;
      const children = adjacency[u]!;
      if (nextChild[u]! < children.length) {
        const v = children[nextChild[u]!]!;
        nextChild[u] = nextChild[u]! + 1;
        if (colour[v] === 0) {
          colour[v] = 1;
          parent[v] = u;
          stack.push(v);
        } else if (colour[v] === 1) {
          // Back edge u → v closes a cycle v → … → u → v.
          const cycle = [u];
          let w = u;
          while (w !== v) {
            w = parent[w]!;
            cycle.push(w);
          }
          cycle.reverse();
          cycle.push(v);
          return cycle;
        }
      } else {
        colour[u] = 2;
        stack.pop();
      }
    }
  }
  return null;
}

/** Adjacency view of a road graph's usable edges (for findCycle and tests). */
export function graphAdjacency(graph: Graph, filter?: EdgeFilter): number[][] {
  const ok = graph.usable(filter);
  const adj: number[][] = Array.from({ length: graph.nodeCount }, () => []);
  for (let e = 0; e < graph.edgeCount; e++) if (ok(e)) adj[graph.edgeFrom[e]!]!.push(graph.edgeTo[e]!);
  return adj;
}

/**
 * Floyd–Warshall all-pairs shortest paths: O(V³) time, O(V²) memory.
 * Laboratory / test oracle only (PRD §08); refuses graphs above `maxNodes`.
 */
export function floydWarshall(
  graph: Graph,
  weight: WeightKind = 'distance',
  filter?: EdgeFilter,
  maxNodes = 400,
): Float64Array {
  const n = graph.nodeCount;
  if (n > maxNodes) throw new RangeError(`Floyd–Warshall limited to ${maxNodes} nodes`);
  const d = new Float64Array(n * n).fill(Infinity);
  for (let i = 0; i < n; i++) d[i * n + i] = 0;
  const ok = graph.usable(filter);
  for (let e = 0; e < graph.edgeCount; e++) {
    if (!ok(e)) continue;
    const idx = graph.edgeFrom[e]! * n + graph.edgeTo[e]!;
    const w = graph.weight(e, weight);
    if (w < d[idx]!) d[idx] = w;
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const dik = d[i * n + k]!;
      if (dik === Infinity) continue;
      for (let j = 0; j < n; j++) {
        const alt = dik + d[k * n + j]!;
        if (alt < d[i * n + j]!) d[i * n + j] = alt;
      }
    }
  }
  return d;
}
