import { haversineM } from './geo.js';

export interface GraphNodeInput {
  id: string;
  lat: number;
  lng: number;
}

export interface GraphEdgeInput {
  from: string;
  to: string;
  distanceM: number;
  travelSec: number;
  restrictions?: readonly string[];
  disabled?: boolean;
}

export interface GraphValidationIssue {
  code: 'DUPLICATE_NODE' | 'INVALID_COORDINATE' | 'INVALID_WEIGHT' | 'DANGLING_EDGE' | 'EMPTY';
  message: string;
  index?: number;
}

export class GraphValidationError extends Error {
  constructor(readonly issues: GraphValidationIssue[]) {
    super(`Graph is invalid: ${issues.length} issue(s); first: ${issues[0]?.message ?? 'n/a'}`);
    this.name = 'GraphValidationError';
  }
}

export type WeightKind = 'distance' | 'time';

/** Which edges a search may use. Disabled edges are always excluded. */
export interface EdgeFilter {
  /** Edges carrying any of these restriction tags are excluded. */
  avoid?: ReadonlySet<string> | readonly string[];
}

const MAX_ISSUES = 100;

/** Validates raw input without building; returns at most 100 issues (FR-05). */
export function validateGraphInput(
  nodes: readonly GraphNodeInput[],
  edges: readonly GraphEdgeInput[],
): GraphValidationIssue[] {
  const issues: GraphValidationIssue[] = [];
  const push = (issue: GraphValidationIssue) => {
    if (issues.length < MAX_ISSUES) issues.push(issue);
  };
  if (nodes.length === 0) push({ code: 'EMPTY', message: 'Graph has no nodes' });
  const seen = new Set<string>();
  nodes.forEach((n, i) => {
    if (seen.has(n.id)) push({ code: 'DUPLICATE_NODE', message: `Duplicate node ${n.id}`, index: i });
    seen.add(n.id);
    if (
      !Number.isFinite(n.lat) ||
      !Number.isFinite(n.lng) ||
      Math.abs(n.lat) > 90 ||
      Math.abs(n.lng) > 180
    ) {
      push({ code: 'INVALID_COORDINATE', message: `Invalid coordinates on node ${n.id}`, index: i });
    }
  });
  edges.forEach((e, i) => {
    if (!seen.has(e.from) || !seen.has(e.to)) {
      push({
        code: 'DANGLING_EDGE',
        message: `Edge ${e.from}→${e.to} references a missing node`,
        index: i,
      });
    }
    for (const [name, w] of [
      ['distanceM', e.distanceM],
      ['travelSec', e.travelSec],
    ] as const) {
      if (!Number.isFinite(w) || w < 0) {
        push({
          code: 'INVALID_WEIGHT',
          message: `Edge ${e.from}→${e.to} has invalid ${name} ${String(w)}`,
          index: i,
        });
      }
    }
  });
  return issues;
}

/**
 * Immutable directed road graph in compressed sparse row (CSR) form: the out-edges of node `u`
 * are `offsets[u] .. offsets[u+1]-1`. Arrays are typed for cache-friendly traversal.
 * Node ids are external strings; algorithms work on dense integer indices.
 */
export class Graph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly nodeIds: readonly string[];
  readonly lat: Float64Array;
  readonly lng: Float64Array;
  readonly offsets: Int32Array;
  /** Per CSR edge slot. */
  readonly edgeFrom: Int32Array;
  readonly edgeTo: Int32Array;
  readonly distanceM: Float64Array;
  readonly travelSec: Float64Array;
  readonly disabled: Uint8Array;
  readonly restrictions: ReadonlyArray<readonly string[] | undefined>;
  /** Largest straight-line speed (m/s) implied by any edge; makes the A* time heuristic admissible. */
  readonly maxStraightLineSpeed: number;
  /** min(1, min over edges of distanceM / straightLine); makes the A* distance heuristic admissible. */
  readonly distanceHeuristicScale: number;

  private readonly index: Map<string, number>;

  private constructor(nodes: readonly GraphNodeInput[], edges: readonly GraphEdgeInput[]) {
    const n = nodes.length;
    const m = edges.length;
    this.nodeCount = n;
    this.edgeCount = m;
    this.nodeIds = nodes.map((x) => x.id);
    this.index = new Map(this.nodeIds.map((id, i) => [id, i]));
    this.lat = Float64Array.from(nodes, (x) => x.lat);
    this.lng = Float64Array.from(nodes, (x) => x.lng);

    // Counting sort of edges by source node.
    const offsets = new Int32Array(n + 1);
    const src = new Int32Array(m);
    for (let i = 0; i < m; i++) {
      const u = this.index.get(edges[i]!.from)!;
      src[i] = u;
      offsets[u + 1] = offsets[u + 1]! + 1;
    }
    for (let u = 0; u < n; u++) offsets[u + 1] = offsets[u + 1]! + offsets[u]!;
    const cursor = offsets.slice(0, n);

    this.offsets = offsets;
    this.edgeFrom = new Int32Array(m);
    this.edgeTo = new Int32Array(m);
    this.distanceM = new Float64Array(m);
    this.travelSec = new Float64Array(m);
    this.disabled = new Uint8Array(m);
    const restrictions: (readonly string[] | undefined)[] = new Array(m);

    let maxSpeed = 0;
    let distScale = 1;
    for (let i = 0; i < m; i++) {
      const e = edges[i]!;
      const u = src[i]!;
      const slot = cursor[u]!;
      cursor[u] = slot + 1;
      const v = this.index.get(e.to)!;
      this.edgeFrom[slot] = u;
      this.edgeTo[slot] = v;
      this.distanceM[slot] = e.distanceM;
      this.travelSec[slot] = e.travelSec;
      this.disabled[slot] = e.disabled ? 1 : 0;
      restrictions[slot] = e.restrictions && e.restrictions.length > 0 ? e.restrictions : undefined;

      const straight = haversineM(this.lat[u]!, this.lng[u]!, this.lat[v]!, this.lng[v]!);
      if (straight > 0) {
        maxSpeed = e.travelSec > 0 ? Math.max(maxSpeed, straight / e.travelSec) : Infinity;
        distScale = Math.min(distScale, e.distanceM / straight);
      }
    }
    this.restrictions = restrictions;
    this.maxStraightLineSpeed = maxSpeed;
    this.distanceHeuristicScale = Math.max(0, distScale);
  }

  /** Builds a graph or throws GraphValidationError with every issue found (up to 100). */
  static build(nodes: readonly GraphNodeInput[], edges: readonly GraphEdgeInput[]): Graph {
    const issues = validateGraphInput(nodes, edges);
    if (issues.length > 0) throw new GraphValidationError(issues);
    return new Graph(nodes, edges);
  }

  indexOf(id: string): number | undefined {
    return this.index.get(id);
  }

  has(id: string): boolean {
    return this.index.has(id);
  }

  weight(edge: number, kind: WeightKind): number {
    return kind === 'distance' ? this.distanceM[edge]! : this.travelSec[edge]!;
  }

  /** Compiles a filter into a fast per-edge predicate. */
  usable(filter?: EdgeFilter): (edge: number) => boolean {
    const avoidList = filter?.avoid;
    const avoid =
      avoidList === undefined
        ? undefined
        : avoidList instanceof Set
          ? avoidList
          : new Set(avoidList as readonly string[]);
    if (!avoid || avoid.size === 0) return (e) => this.disabled[e] === 0;
    return (e) => {
      if (this.disabled[e] !== 0) return false;
      const tags = this.restrictions[e];
      if (tags) for (const t of tags) if (avoid.has(t)) return false;
      return true;
    };
  }

  /** Cheapest usable edge u→v by the given weight, or -1. Used by the independent validator. */
  findEdge(u: number, v: number, kind: WeightKind, ok: (edge: number) => boolean): number {
    let best = -1;
    for (let e = this.offsets[u]!; e < this.offsets[u + 1]!; e++) {
      if (this.edgeTo[e] === v && ok(e) && (best < 0 || this.weight(e, kind) < this.weight(best, kind))) {
        best = e;
      }
    }
    return best;
  }

  /** Nearest node by straight-line distance (linear scan; a KD-tree is the P1 upgrade). */
  nearestNode(lat: number, lng: number): number {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < this.nodeCount; i++) {
      const d = haversineM(lat, lng, this.lat[i]!, this.lng[i]!);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
}
