import { z } from 'zod';
import { latLngSchema, nodeIdSchema, objectIdSchema } from '../common.js';

export const restrictionSchema = z.string().trim().min(1).max(32).toUpperCase();

export const graphNodeSchema = z.object({ id: nodeIdSchema }).merge(latLngSchema);
export type GraphNodeInput = z.infer<typeof graphNodeSchema>;

export const graphEdgeSchema = z.object({
  from: nodeIdSchema,
  to: nodeIdSchema,
  /** Non-negative finite weights only (PRD FR-05). */
  distanceM: z.number().finite().nonnegative(),
  travelSec: z.number().finite().nonnegative(),
  restrictions: z.array(restrictionSchema).max(8).default([]),
  disabled: z.boolean().default(false),
  /** Convenience for imports: also create the reverse edge. Edges are directed otherwise. */
  bidirectional: z.boolean().default(false),
});
export type GraphEdgeInput = z.infer<typeof graphEdgeSchema>;

/** Hard upper bounds for a single request; the API may enforce lower configured caps. */
export const GRAPH_HARD_MAX_NODES = 200_000;
export const GRAPH_HARD_MAX_EDGES = 800_000;

export const graphImportSchema = z.object({
  name: z.string().trim().min(1).max(120).default('road-network'),
  nodes: z.array(graphNodeSchema).min(1).max(GRAPH_HARD_MAX_NODES),
  edges: z.array(graphEdgeSchema).max(GRAPH_HARD_MAX_EDGES),
});
export type GraphImportRequest = z.infer<typeof graphImportSchema>;

/** Close or reopen an edge; produces a new graph version (PRD FR-05). */
export const edgeStatusSchema = z.object({
  from: nodeIdSchema,
  to: nodeIdSchema,
  disabled: z.boolean(),
});

export const WeightType = { DISTANCE: 'distance', TIME: 'time' } as const;
export type WeightType = (typeof WeightType)[keyof typeof WeightType];

export const shortestRouteSchema = z.object({
  graphId: objectIdSchema.optional(),
  from: nodeIdSchema,
  to: nodeIdSchema,
  weight: z.nativeEnum(WeightType).default('distance'),
  algorithm: z.enum(['dijkstra', 'astar']).default('dijkstra'),
  /** Edges carrying any of these restriction tags are excluded. */
  avoid: z.array(restrictionSchema).max(8).default([]),
});
export type ShortestRouteRequest = z.infer<typeof shortestRouteSchema>;

export interface GraphSummary {
  id: string;
  version: number;
  name: string;
  nodeCount: number;
  edgeCount: number;
  active: boolean;
  createdAt: string;
}

export interface ShortestRouteResponse {
  status: 'FOUND' | 'UNREACHABLE';
  graphVersion: number;
  nodes: string[];
  distanceM: number | null;
  durationSec: number | null;
  expandedNodes: number;
  elapsedMs: number;
  algorithm: 'dijkstra' | 'astar';
  cached: boolean;
}
