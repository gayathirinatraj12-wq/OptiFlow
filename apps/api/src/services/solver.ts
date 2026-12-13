import {
  defaultNormalization,
  Graph,
  planBaseline,
  planDeliveries,
  type GraphEdgeInput,
  type GraphNodeInput,
  type PlanningDepot,
  type PlanningOrder,
  type PlanningVehicle,
  type PlanSolution,
  type SolveResult,
} from '@optiflow/algorithms';
import type { ObjectiveWeights } from '@optiflow/contracts';

/** Plain, structured-cloneable input so the solver can run in a worker thread. */
export interface PlanSolverInput {
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
  depots: PlanningDepot[];
  vehicles: PlanningVehicle[];
  orders: PlanningOrder[];
  weights: ObjectiveWeights;
  deadlineMs: number;
  seed: number;
}

export interface PlanSolverOutput {
  optimized: SolveResult<PlanSolution>;
  baseline: SolveResult<PlanSolution>;
}

export type PlanSolver = (input: PlanSolverInput) => Promise<PlanSolverOutput>;

/** Runs baseline and optimized planners on identical input with a shared normalisation. */
export function solvePlan(input: PlanSolverInput): PlanSolverOutput {
  const graph = Graph.build(input.nodes, input.edges);
  const base = {
    graph,
    depots: input.depots,
    vehicles: input.vehicles,
    orders: input.orders,
    weights: input.weights,
  };
  const normalization = defaultNormalization(base);
  const planning = { ...base, normalization };
  const baseline = planBaseline(planning, { seed: input.seed, deadlineMs: input.deadlineMs });
  const optimized = planDeliveries(planning, { seed: input.seed, deadlineMs: input.deadlineMs });
  return { optimized, baseline };
}

/** Same-thread solver (tests, single-process mode). The worker uses a worker-thread solver. */
export const inlineSolver: PlanSolver = async (input) => solvePlan(input);
