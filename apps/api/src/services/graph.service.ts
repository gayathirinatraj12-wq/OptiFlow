import {
  aStar,
  dijkstra,
  Graph,
  type GraphEdgeInput,
  type GraphNodeInput,
} from '@optiflow/algorithms';
import {
  ErrorCode,
  type GraphImportRequest,
  type GraphSummary,
  type ShortestRouteRequest,
  type ShortestRouteResponse,
} from '@optiflow/contracts';
import type { Types } from 'mongoose';
import type { Config } from '../config.js';
import { inTransaction } from '../db/connection.js';
import { GraphChunk, GraphVersion } from '../db/models.js';
import { AppError, businessRule, notFound } from '../errors.js';
import type { Actor } from '../http/context.js';
import { oid, recordAudit, requireObjectId } from './common.js';

const CHUNK_SIZE = 5_000;

/** Small bounded FIFO cache. Keys embed immutable versions, so entries never go stale. */
export class BoundedCache<K, V> {
  private readonly map = new Map<K, V>();
  constructor(private readonly max: number) {}
  get(key: K): V | undefined {
    return this.map.get(key);
  }
  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
  }
  get size() {
    return this.map.size;
  }
}

export interface LoadedGraph {
  id: string;
  version: number;
  graph: Graph;
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
}

function summary(doc: {
  _id: Types.ObjectId;
  version: number;
  name: string;
  nodeCount: number;
  edgeCount: number;
  active?: boolean | null;
  createdAt?: Date;
}): GraphSummary {
  return {
    id: String(doc._id),
    version: doc.version,
    name: doc.name,
    nodeCount: doc.nodeCount,
    edgeCount: doc.edgeCount,
    active: Boolean(doc.active),
    createdAt: (doc.createdAt ?? new Date(0)).toISOString(),
  };
}

export class GraphService {
  private readonly graphs = new BoundedCache<string, LoadedGraph>(8);
  private readonly routes = new BoundedCache<string, ShortestRouteResponse>(2_000);

  constructor(private readonly config: Config) {}

  /** Expands bidirectional edges, validates (FR-05) and enforces configured size caps. */
  normalise(input: GraphImportRequest): { nodes: GraphNodeInput[]; edges: GraphEdgeInput[] } {
    const nodes = input.nodes.map((n) => ({ id: n.id, lat: n.lat, lng: n.lng }));
    const edges: GraphEdgeInput[] = [];
    for (const e of input.edges) {
      const base = {
        distanceM: e.distanceM,
        travelSec: e.travelSec,
        restrictions: e.restrictions,
        disabled: e.disabled,
      };
      edges.push({ from: e.from, to: e.to, ...base });
      if (e.bidirectional) edges.push({ from: e.to, to: e.from, ...base });
    }
    if (nodes.length > this.config.MAX_GRAPH_NODES || edges.length > this.config.MAX_GRAPH_EDGES) {
      throw new AppError(ErrorCode.LIMIT_EXCEEDED, 'Graph exceeds the configured size limits', {
        maxNodes: this.config.MAX_GRAPH_NODES,
        maxEdges: this.config.MAX_GRAPH_EDGES,
      });
    }
    Graph.build(nodes, edges); // throws GraphValidationError → 400 with every issue
    return { nodes, edges };
  }

  /** Stores a new immutable graph version and makes it the tenant's active graph. */
  async importGraph(actor: Actor, input: GraphImportRequest, parentGraphId: Types.ObjectId | null = null) {
    const { nodes, edges } = this.normalise(input);
    return this.storeVersion(actor, input.name, nodes, edges, parentGraphId);
  }

  private async storeVersion(
    actor: Actor,
    name: string,
    nodes: GraphNodeInput[],
    edges: GraphEdgeInput[],
    parentGraphId: Types.ObjectId | null,
  ): Promise<GraphSummary> {
    const tenantId = oid(actor.tenantId);
    return inTransaction(async (session) => {
      const latest = await GraphVersion.findOne({ tenantId }).sort({ version: -1 }).session(session).lean();
      const version = (latest?.version ?? 0) + 1;
      await GraphVersion.updateMany({ tenantId, active: true }, { active: false }, { session });
      const [doc] = await GraphVersion.create(
        [
          {
            tenantId,
            version,
            name,
            nodeCount: nodes.length,
            edgeCount: edges.length,
            active: true,
            parentGraphId,
            createdBy: actor.userId ? oid(actor.userId) : null,
          },
        ],
        { session },
      );
      const chunks: { graphId: Types.ObjectId; kind: 'nodes' | 'edges'; seq: number; data: unknown }[] = [];
      for (let i = 0; i < nodes.length; i += CHUNK_SIZE) {
        chunks.push({ graphId: doc!._id, kind: 'nodes', seq: i / CHUNK_SIZE, data: nodes.slice(i, i + CHUNK_SIZE) });
      }
      for (let i = 0; i < edges.length; i += CHUNK_SIZE) {
        chunks.push({ graphId: doc!._id, kind: 'edges', seq: i / CHUNK_SIZE, data: edges.slice(i, i + CHUNK_SIZE) });
      }
      if (chunks.length > 0) await GraphChunk.insertMany(chunks, { session });
      await recordAudit(session, actor, 'graph.imported', 'graph', doc!._id, {
        version,
        nodeCount: nodes.length,
        edgeCount: edges.length,
      });
      return summary(doc!.toObject());
    });
  }

  /** Closes or reopens an edge by creating a new graph version (FR-05). */
  async setEdgeStatus(actor: Actor, from: string, to: string, disabled: boolean): Promise<GraphSummary> {
    const current = await this.loadActive(actor.tenantId);
    let matched = 0;
    const edges = current.edges.map((e) => {
      if (e.from === from && e.to === to) {
        matched++;
        return { ...e, disabled };
      }
      return e;
    });
    if (matched === 0) throw notFound(`Edge ${from} → ${to}`);
    const parent = await GraphVersion.findById(current.id).lean();
    return this.storeVersion(actor, parent?.name ?? 'road-network', current.nodes, edges, oid(current.id));
  }

  async list(tenantId: string): Promise<GraphSummary[]> {
    const docs = await GraphVersion.find({ tenantId: oid(tenantId) }).sort({ version: -1 }).limit(50).lean();
    return docs.map(summary);
  }

  async activeVersion(tenantId: string) {
    return GraphVersion.findOne({ tenantId: oid(tenantId), active: true }).lean();
  }

  async loadActive(tenantId: string): Promise<LoadedGraph> {
    const active = await this.activeVersion(tenantId);
    if (!active) throw businessRule('No road graph has been imported yet');
    return this.load(tenantId, String(active._id));
  }

  /** Loads (and caches) an immutable graph version, scoped to the tenant. */
  async load(tenantId: string, graphId: string): Promise<LoadedGraph> {
    const cacheKey = `${tenantId}:${graphId}`;
    const cached = this.graphs.get(cacheKey);
    if (cached) return cached;
    const meta = await GraphVersion.findOne({ _id: requireObjectId(graphId, 'graphId'), tenantId: oid(tenantId) }).lean();
    if (!meta) throw notFound('Graph');
    const chunks = await GraphChunk.find({ graphId: meta._id }).sort({ kind: 1, seq: 1 }).lean();
    const nodes = chunks.filter((c) => c.kind === 'nodes').flatMap((c) => c.data as GraphNodeInput[]);
    const edges = chunks.filter((c) => c.kind === 'edges').flatMap((c) => c.data as GraphEdgeInput[]);
    const loaded: LoadedGraph = { id: String(meta._id), version: meta.version, graph: Graph.build(nodes, edges), nodes, edges };
    this.graphs.set(cacheKey, loaded);
    return loaded;
  }

  /** FR-06 point query with a bounded cache keyed by every input that affects the answer. */
  async shortestRoute(tenantId: string, req: ShortestRouteRequest): Promise<ShortestRouteResponse> {
    const loaded = req.graphId ? await this.load(tenantId, req.graphId) : await this.loadActive(tenantId);
    const avoid = [...new Set(req.avoid)].sort();
    const key = [tenantId, loaded.id, req.from, req.to, req.weight, req.algorithm, avoid.join(',')].join('|');
    const hit = this.routes.get(key);
    if (hit) return { ...hit, cached: true };
    const g = loaded.graph;
    const s = g.indexOf(req.from);
    const t = g.indexOf(req.to);
    if (s === undefined || t === undefined) {
      throw new AppError(ErrorCode.NOT_FOUND, 'Unknown node', { from: s !== undefined, to: t !== undefined });
    }
    const fn = req.algorithm === 'astar' ? aStar : dijkstra;
    const r = fn(g, s, t, { weight: req.weight, filter: { avoid } });
    const response: ShortestRouteResponse = {
      status: r.status,
      graphVersion: loaded.version,
      nodes: r.nodes.map((i) => g.nodeIds[i]!),
      distanceM: r.status === 'FOUND' ? r.distanceM : null,
      durationSec: r.status === 'FOUND' ? r.durationSec : null,
      expandedNodes: r.expandedNodes,
      elapsedMs: Math.round(r.elapsedMs * 1000) / 1000,
      algorithm: req.algorithm,
      cached: false,
    };
    this.routes.set(key, response);
    return response;
  }
}
