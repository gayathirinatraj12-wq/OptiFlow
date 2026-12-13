import { MinHeap } from '../structures/min-heap.js';
import { haversineM } from './geo.js';
import type { EdgeFilter, Graph, WeightKind } from './graph.js';

export interface ShortestPathOptions {
  weight?: WeightKind;
  filter?: EdgeFilter;
}

/**
 * Single-source shortest-path tree. `cost` is the optimised weight; `other` accumulates the
 * other weight along the same tree (e.g. distance when optimising time), so both are reported
 * for the chosen path without a second search.
 */
export interface ShortestPathTree {
  source: number;
  weight: WeightKind;
  cost: Float64Array;
  other: Float64Array;
  /** CSR edge slot used to reach each node, or -1. */
  prevEdge: Int32Array;
  expandedNodes: number;
}

export interface PathResult {
  status: 'FOUND' | 'UNREACHABLE';
  /** Dense node indices, source first. Empty when unreachable. */
  nodes: number[];
  /** CSR edge slots along the path. */
  edges: number[];
  distanceM: number;
  durationSec: number;
  expandedNodes: number;
  elapsedMs: number;
}

/**
 * Dijkstra with a binary heap and lazy deletion: O((V + E) log V) for non-negative weights
 * (PRD FR-06). Stops early once every node in `targets` is settled, when given.
 */
export function dijkstraTree(
  graph: Graph,
  source: number,
  options: ShortestPathOptions & { targets?: readonly number[] } = {},
): ShortestPathTree {
  const weight = options.weight ?? 'distance';
  const n = graph.nodeCount;
  const cost = new Float64Array(n).fill(Infinity);
  const other = new Float64Array(n).fill(Infinity);
  const prevEdge = new Int32Array(n).fill(-1);
  const settled = new Uint8Array(n);
  const ok = graph.usable(options.filter);
  const primary = weight === 'distance' ? graph.distanceM : graph.travelSec;
  const secondary = weight === 'distance' ? graph.travelSec : graph.distanceM;

  let remaining = -1;
  let isTarget: Uint8Array | undefined;
  if (options.targets) {
    isTarget = new Uint8Array(n);
    remaining = 0;
    for (const t of options.targets) {
      if (isTarget[t] === 0) {
        isTarget[t] = 1;
        remaining++;
      }
    }
  }

  cost[source] = 0;
  other[source] = 0;
  const heap = new MinHeap<number>();
  heap.push(0, source);
  let expanded = 0;
  while (!heap.isEmpty()) {
    const { priority: d, value: u } = heap.pop()!;
    if (settled[u] === 1 || d > cost[u]!) continue; // stale entry
    settled[u] = 1;
    expanded++;
    if (isTarget && isTarget[u] === 1 && --remaining === 0) break;
    const end = graph.offsets[u + 1]!;
    for (let e = graph.offsets[u]!; e < end; e++) {
      if (!ok(e)) continue;
      const v = graph.edgeTo[e]!;
      const nd = d + primary[e]!;
      if (nd < cost[v]!) {
        cost[v] = nd;
        other[v] = other[u]! + secondary[e]!;
        prevEdge[v] = e;
        heap.push(nd, v);
      }
    }
  }
  return { source, weight, cost, other, prevEdge, expandedNodes: expanded };
}

/** Walks predecessor edges back from `target`. Returns null when unreachable. */
export function extractPath(
  graph: Graph,
  tree: ShortestPathTree,
  target: number,
): { nodes: number[]; edges: number[] } | null {
  if (!Number.isFinite(tree.cost[target]!)) return null;
  const nodes = [target];
  const edges: number[] = [];
  let v = target;
  while (v !== tree.source) {
    const e = tree.prevEdge[v]!;
    edges.push(e);
    v = graph.edgeFrom[e]!;
    nodes.push(v);
  }
  nodes.reverse();
  edges.reverse();
  return { nodes, edges };
}

function toResult(
  graph: Graph,
  tree: ShortestPathTree,
  target: number,
  elapsedMs: number,
): PathResult {
  const path = extractPath(graph, tree, target);
  if (!path) {
    return {
      status: 'UNREACHABLE',
      nodes: [],
      edges: [],
      distanceM: Infinity,
      durationSec: Infinity,
      expandedNodes: tree.expandedNodes,
      elapsedMs,
    };
  }
  const c = tree.cost[target]!;
  const o = tree.other[target]!;
  return {
    status: 'FOUND',
    nodes: path.nodes,
    edges: path.edges,
    distanceM: tree.weight === 'distance' ? c : o,
    durationSec: tree.weight === 'distance' ? o : c,
    expandedNodes: tree.expandedNodes,
    elapsedMs,
  };
}

/** Point-to-point Dijkstra with early exit at the target. */
export function dijkstra(
  graph: Graph,
  source: number,
  target: number,
  options: ShortestPathOptions = {},
): PathResult {
  const t0 = performance.now();
  const tree = dijkstraTree(graph, source, { ...options, targets: [target] });
  return toResult(graph, tree, target, performance.now() - t0);
}

/**
 * A* search (PRD FR-06). Heuristics are admissible and consistent by construction:
 *  - distance: straight-line metres × graph.distanceHeuristicScale (≤ 1, derived so no edge is
 *    shorter than its scaled straight line);
 *  - time: straight-line metres ÷ graph.maxStraightLineSpeed (the fastest straight-line speed
 *    any edge implies).
 * Hence A* returns the same optimal cost as Dijkstra (AC-06), usually expanding fewer nodes.
 */
export function aStar(
  graph: Graph,
  source: number,
  target: number,
  options: ShortestPathOptions = {},
): PathResult {
  const t0 = performance.now();
  const weight = options.weight ?? 'distance';
  const n = graph.nodeCount;
  const tLat = graph.lat[target]!;
  const tLng = graph.lng[target]!;
  const factor =
    weight === 'distance'
      ? graph.distanceHeuristicScale
      : graph.maxStraightLineSpeed > 0 && Number.isFinite(graph.maxStraightLineSpeed)
        ? 1 / graph.maxStraightLineSpeed
        : 0;
  const h = (v: number) =>
    factor === 0 ? 0 : haversineM(graph.lat[v]!, graph.lng[v]!, tLat, tLng) * factor;

  const cost = new Float64Array(n).fill(Infinity);
  const other = new Float64Array(n).fill(Infinity);
  const prevEdge = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const ok = graph.usable(options.filter);
  const primary = weight === 'distance' ? graph.distanceM : graph.travelSec;
  const secondary = weight === 'distance' ? graph.travelSec : graph.distanceM;

  cost[source] = 0;
  other[source] = 0;
  const heap = new MinHeap<number>();
  heap.push(h(source), source);
  let expanded = 0;
  while (!heap.isEmpty()) {
    const u = heap.pop()!.value;
    if (closed[u] === 1) continue;
    closed[u] = 1;
    expanded++;
    if (u === target) break;
    const g = cost[u]!;
    const end = graph.offsets[u + 1]!;
    for (let e = graph.offsets[u]!; e < end; e++) {
      if (!ok(e)) continue;
      const v = graph.edgeTo[e]!;
      if (closed[v] === 1) continue;
      const ng = g + primary[e]!;
      if (ng < cost[v]!) {
        cost[v] = ng;
        other[v] = other[u]! + secondary[e]!;
        prevEdge[v] = e;
        heap.push(ng + h(v), v);
      }
    }
  }
  const tree: ShortestPathTree = { source, weight, cost, other, prevEdge, expandedNodes: expanded };
  return toResult(graph, tree, target, performance.now() - t0);
}
