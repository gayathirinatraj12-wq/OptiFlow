import { z } from 'zod';
import { dateSchema, latLngSchema, nonNegIntSchema, objectIdSchema } from '../common.js';

export const objectiveWeightsSchema = z.object({
  distance: z.number().finite().nonnegative().default(1),
  cost: z.number().finite().nonnegative().default(0.5),
  lateness: z.number().finite().nonnegative().default(0.25),
});
export type ObjectiveWeights = z.infer<typeof objectiveWeightsSchema>;

export const createPlanSchema = z.object({
  /** Any instant on the planning day; shifts are anchored to that day's UTC midnight. */
  planningDate: dateSchema,
  orderIds: z.array(objectIdSchema).max(5_000).optional(),
  vehicleIds: z.array(objectIdSchema).max(1_000).optional(),
  deadlineMs: z.number().int().min(1_000).max(120_000).default(30_000),
  seed: z.number().int().min(0).max(2 ** 31 - 1).default(1),
  weights: objectiveWeightsSchema.default({}),
});
export type CreatePlanRequest = z.infer<typeof createPlanSchema>;

export const approvePlanSchema = z.object({ version: nonNegIntSchema });

export const TripEventType = {
  ACKNOWLEDGE: 'ACKNOWLEDGE',
  START: 'START',
  POSITION: 'POSITION',
  ARRIVE: 'ARRIVE',
  COMPLETE: 'COMPLETE',
  FAIL: 'FAIL',
} as const;
export type TripEventType = (typeof TripEventType)[keyof typeof TripEventType];

export const tripEventSchema = z
  .object({
    /** Monotonic per trip; older or repeated sequences are ignored. */
    sequence: nonNegIntSchema,
    type: z.nativeEnum(TripEventType),
    stopId: objectIdSchema.optional(),
    location: latLngSchema.optional(),
    observedAt: dateSchema,
    reason: z.string().trim().max(200).optional(),
  })
  .refine((e) => !['ARRIVE', 'COMPLETE', 'FAIL'].includes(e.type) || e.stopId !== undefined, {
    message: 'stopId is required for stop events',
    path: ['stopId'],
  })
  .refine((e) => e.type !== 'POSITION' || e.location !== undefined, {
    message: 'location is required for POSITION events',
    path: ['location'],
  });
export type TripEventRequest = z.infer<typeof tripEventSchema>;

export const BenchmarkFamily = {
  SHORTEST_PATH: 'shortest-path',
  ROUTING: 'routing',
  ASSIGNMENT: 'assignment',
  KNAPSACK: 'knapsack',
  STRING_SEARCH: 'string-search',
} as const;
export type BenchmarkFamily = (typeof BenchmarkFamily)[keyof typeof BenchmarkFamily];

export const benchmarkAlgorithms: Readonly<Record<BenchmarkFamily, readonly string[]>> = {
  'shortest-path': ['dijkstra', 'astar'],
  routing: ['nearest-neighbor', 'nearest-neighbor+2opt', 'held-karp'],
  assignment: ['hungarian', 'greedy'],
  knapsack: ['knapsack-dp', 'greedy-ratio'],
  'string-search': ['kmp', 'rabin-karp', 'naive'],
};

export const createBenchmarkSchema = z
  .object({
    family: z.nativeEnum(BenchmarkFamily),
    algorithms: z.array(z.string()).min(1).max(5),
    size: z.number().int().min(2).max(20_000),
    seed: z.number().int().min(0).max(2 ** 31 - 1).default(42),
    trials: z.number().int().min(1).max(50).default(5),
    warmup: z.number().int().min(0).max(10).default(1),
    timeoutMs: z.number().int().min(100).max(120_000).default(10_000),
  })
  .refine((b) => b.algorithms.every((a) => benchmarkAlgorithms[b.family].includes(a)), {
    message: 'Unknown algorithm for this family',
    path: ['algorithms'],
  })
  .refine((b) => b.size <= benchmarkMaxSize[b.family], {
    message: 'Input size too large for this problem family',
    path: ['size'],
  });

/** Per-family input caps keep memory bounded (an n×n matrix, an n·C DP table, …). */
export const benchmarkMaxSize: Readonly<Record<BenchmarkFamily, number>> = {
  'shortest-path': 20_000,
  routing: 500,
  assignment: 300,
  knapsack: 1_000,
  'string-search': 20_000,
};
export type CreateBenchmarkRequest = z.infer<typeof createBenchmarkSchema>;
