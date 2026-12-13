import { haversineM } from '../graph/geo.js';
import type { GraphEdgeInput, GraphNodeInput } from '../graph/graph.js';
import type { Rng } from '../structures/prng.js';

export interface GeneratedGraph {
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
}

/** Random speed in m/s between ~18 and ~72 km/h. */
const randomSpeed = (rng: Rng) => 5 + rng.next() * 15;

function edgeBetween(
  rng: Rng,
  a: GraphNodeInput,
  b: GraphNodeInput,
  extra: Partial<GraphEdgeInput> = {},
): GraphEdgeInput {
  // Road distance is the straight line times a detour factor in [1, 1.4].
  const distanceM = Math.round(haversineM(a.lat, a.lng, b.lat, b.lng) * (1 + rng.next() * 0.4));
  const travelSec = Math.max(1, Math.round(distanceM / randomSpeed(rng)));
  return { from: a.id, to: b.id, distanceM, travelSec, ...extra };
}

/**
 * Random directed graph with `n` nodes in a ~10 km box and about `m` edges.
 * Includes a random spanning path so most nodes are reachable; `restrictedShare` of edges
 * carry a NO_TRUCKS tag and `disabledShare` are closed.
 */
export function randomGraph(
  rng: Rng,
  n: number,
  m: number,
  opts: { restrictedShare?: number; disabledShare?: number; origin?: [number, number] } = {},
): GeneratedGraph {
  const [lat0, lng0] = opts.origin ?? [12.97, 77.59];
  const nodes: GraphNodeInput[] = Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    lat: lat0 + rng.next() * 0.09,
    lng: lng0 + rng.next() * 0.09,
  }));
  const edges: GraphEdgeInput[] = [];
  const tag = () => {
    const extra: Partial<GraphEdgeInput> = {};
    if (rng.next() < (opts.restrictedShare ?? 0)) extra.restrictions = ['NO_TRUCKS'];
    if (rng.next() < (opts.disabledShare ?? 0)) extra.disabled = true;
    return extra;
  };
  const order = rng.shuffle(nodes.map((_, i) => i));
  for (let i = 1; i < n; i++) {
    edges.push(edgeBetween(rng, nodes[order[i - 1]!]!, nodes[order[i]!]!, tag()));
  }
  while (edges.length < m && n > 1) {
    const a = rng.int(0, n - 1);
    let b = rng.int(0, n - 1);
    if (b === a) b = (b + 1) % n;
    edges.push(edgeBetween(rng, nodes[a]!, nodes[b]!, tag()));
  }
  return { nodes, edges };
}

/**
 * Grid "city": rows × cols intersections ~`spacingM` apart. Streets are two-way except a
 * share of one-way streets; optionally adds a disconnected island of `islandNodes` nodes
 * (useful for UNREACHABLE cases).
 */
export function gridCity(
  rng: Rng,
  rows: number,
  cols: number,
  opts: {
    spacingM?: number;
    oneWayShare?: number;
    islandNodes?: number;
    origin?: [number, number];
  } = {},
): GeneratedGraph {
  const spacing = opts.spacingM ?? 250;
  const [lat0, lng0] = opts.origin ?? [12.9, 77.5];
  const dLat = spacing / 111_320;
  const dLng = spacing / (111_320 * Math.cos((lat0 * Math.PI) / 180));
  const nodes: GraphNodeInput[] = [];
  const id = (r: number, c: number) => `g${r}_${c}`;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      nodes.push({
        id: id(r, c),
        lat: lat0 + r * dLat + (rng.next() - 0.5) * dLat * 0.2,
        lng: lng0 + c * dLng + (rng.next() - 0.5) * dLng * 0.2,
      });
    }
  }
  const at = (r: number, c: number) => nodes[r * cols + c]!;
  const edges: GraphEdgeInput[] = [];
  const oneWay = opts.oneWayShare ?? 0.1;
  const link = (a: GraphNodeInput, b: GraphNodeInput) => {
    const fwd = edgeBetween(rng, a, b);
    if (rng.next() < oneWay) {
      edges.push(rng.next() < 0.5 ? fwd : { ...fwd, from: b.id, to: a.id });
    } else {
      edges.push(fwd, { ...fwd, from: b.id, to: a.id });
    }
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) link(at(r, c), at(r, c + 1));
      if (r + 1 < rows) link(at(r, c), at(r + 1, c));
    }
  }
  // One-way streets can strand a node; guarantee strong connectivity with a two-way ring road.
  const ring: GraphNodeInput[] = [];
  for (let c = 0; c < cols; c++) ring.push(at(0, c));
  for (let r = 1; r < rows; r++) ring.push(at(r, cols - 1));
  for (let c = cols - 2; c >= 0; c--) ring.push(at(rows - 1, c));
  for (let r = rows - 2; r > 0; r--) ring.push(at(r, 0));
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (a !== b) {
      const e = edgeBetween(rng, a, b);
      edges.push(e, { ...e, from: b.id, to: a.id });
    }
  }
  // Interior one-way nodes: add a two-way spoke to the ring for each interior row/col pair.
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const a = at(r, c);
      const b = at(r, c - 1);
      const e = edgeBetween(rng, a, b);
      edges.push(e, { ...e, from: b.id, to: a.id });
    }
  }
  const island = opts.islandNodes ?? 0;
  for (let i = 0; i < island; i++) {
    nodes.push({
      id: `island${i}`,
      lat: lat0 - 0.05 + i * dLat,
      lng: lng0 - 0.05,
    });
    if (i > 0) {
      const a = nodes[nodes.length - 2]!;
      const b = nodes[nodes.length - 1]!;
      const e = edgeBetween(rng, a, b);
      edges.push(e, { ...e, from: b.id, to: a.id });
    }
  }
  return { nodes, edges };
}

/** Random cost matrix with optional infeasible (Infinity) cells. */
export function randomMatrix(
  rng: Rng,
  rows: number,
  cols: number,
  maxCost = 100,
  infeasibleShare = 0,
): number[][] {
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () =>
      rng.next() < infeasibleShare ? Infinity : rng.int(0, maxCost),
    ),
  );
}
