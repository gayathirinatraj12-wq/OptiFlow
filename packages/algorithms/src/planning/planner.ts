import type { ObjectiveWeights, UnservedOrder, Violation } from '@optiflow/contracts';
import { ALGORITHM_VERSION, Deadline, type SolveOptions, type SolveResult } from '../contract.js';
import { haversineM } from '../graph/geo.js';
import { buildCostMatrix } from '../routing/cost-matrix.js';
import { topologicalSort } from '../scheduling/topological-sort.js';
import { validatePlan } from '../validation/validate-plan.js';
import {
  cheapestInsertion,
  cloneState,
  emptyState,
  nearestNeighborFirstFit,
  totalScore,
  type RouteState,
  type Unserved,
} from './construct.js';
import type { GroupContext } from './context.js';
import { expandRoute } from './expand.js';
import { reassignTrips, relocate, twoOptRoutes, type ImproveCounters } from './improve.js';
import { computeObjective, compareCandidates } from './objective.js';
import {
  DEFAULT_WEIGHTS,
  type ObjectiveNormalization,
  type PlannedRoute,
  type PlanningInput,
  type PlanningOrder,
  type PlanSolution,
} from './types.js';

export const OPTIMIZED_ALGORITHM = 'insertion+hungarian+2opt+relocate';
export const BASELINE_ALGORITHM = 'nearest-neighbor+first-fit';

type Strategy = 'optimized' | 'baseline';

/**
 * Normalisation reference: every order served by its own depot round trip by an average
 * vehicle, plus one hour of lateness per order. Derived only from the input, so all
 * candidates built from the same snapshot share it.
 */
export function defaultNormalization(input: PlanningInput): ObjectiveNormalization {
  const depots = new Map(input.depots.map((d) => [d.id, d]));
  const g = input.graph;
  const avgPerKm =
    input.vehicles.reduce((s, v) => s + v.costPerKmMinor, 0) / Math.max(1, input.vehicles.length);
  const avgFixed =
    input.vehicles.reduce((s, v) => s + v.fixedCostMinor, 0) / Math.max(1, input.vehicles.length);
  let distance = 0;
  for (const o of input.orders) {
    const depot = depots.get(o.depotId);
    const a = depot ? g.indexOf(depot.nodeId) : undefined;
    const b = g.indexOf(o.nodeId);
    if (a === undefined || b === undefined) continue;
    // Straight-line lower bound keeps this cheap; it only sets a scale.
    distance += 2 * haversineM(g.lat[a]!, g.lng[a]!, g.lat[b]!, g.lng[b]!);
  }
  return {
    distanceM: Math.max(1, distance),
    costMinor: Math.max(1, (avgPerKm * distance) / 1000 + avgFixed * Math.min(input.orders.length, input.vehicles.length)),
    latenessSec: Math.max(1, 3600 * input.orders.length),
  };
}

interface Prepared {
  weights: ObjectiveWeights;
  norm: ObjectiveNormalization;
  orderById: Map<string, PlanningOrder>;
  /** Orders rejected before optimisation, with reasons. */
  preUnserved: UnservedOrder[];
  /** Orders to plan, in priority-respecting topological order. */
  queue: PlanningOrder[];
  cycle: string[] | null;
}

function prepare(input: PlanningInput): Prepared {
  const weights = { ...DEFAULT_WEIGHTS, ...input.weights };
  const norm = input.normalization ?? defaultNormalization(input);
  const orderById = new Map(input.orders.map((o) => [o.id, o]));
  const depotIds = new Set(input.depots.map((d) => d.id));
  const preUnserved: UnservedOrder[] = [];
  const reject = new Set<string>();
  const fail = (o: PlanningOrder, reason: UnservedOrder['reason'], detail?: string) => {
    reject.add(o.id);
    preUnserved.push({ orderId: o.id, reason, ...(detail ? { detail } : {}) });
  };
  for (const o of input.orders) {
    if (!o.reserved) fail(o, 'NO_STOCK', 'Order has no active stock reservation');
    else if (!depotIds.has(o.depotId)) fail(o, 'NO_ELIGIBLE_VEHICLE', 'Reserving warehouse is not a depot');
    else if (!input.graph.has(o.nodeId)) fail(o, 'UNREACHABLE', 'Destination node is not in the graph');
  }

  // Dependencies: block planning on cycles (FR-11); unplannable dependencies cascade.
  const ids = input.orders.map((o) => o.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const adjacency: number[][] = ids.map(() => []);
  for (const o of input.orders) {
    for (const dep of o.dependsOn) {
      const d = index.get(dep);
      if (d !== undefined) adjacency[d]!.push(index.get(o.id)!);
    }
  }
  const topo = topologicalSort(adjacency, (i) => input.orders[i]!.priority);
  if (!topo.ok) {
    return { weights, norm, orderById, preUnserved, queue: [], cycle: topo.cycle.map((i) => ids[i]!) };
  }
  const queue: PlanningOrder[] = [];
  for (const i of topo.order) {
    const o = input.orders[i]!;
    if (reject.has(o.id)) continue;
    const badDep = o.dependsOn.find((d) => {
      const dep = orderById.get(d);
      return !dep || reject.has(d) || dep.depotId !== o.depotId;
    });
    if (badDep !== undefined) {
      fail(o, 'DEPENDENCY_UNSERVED', `Dependency ${badDep} cannot be served on the same route`);
      continue;
    }
    queue.push(o);
  }
  return { weights, norm, orderById, preUnserved, queue, cycle: null };
}

function buildGroups(input: PlanningInput, prep: Prepared): GroupContext[] {
  const filter = { avoid: input.avoid ?? [] };
  const groups: GroupContext[] = [];
  for (const depot of input.depots) {
    const orders = prep.queue.filter((o) => o.depotId === depot.id);
    if (orders.length === 0) continue;
    const vehicles = input.vehicles.filter((v) => v.depotId === depot.id && v.available);
    const depotNode = input.graph.indexOf(depot.nodeId);
    if (depotNode === undefined) {
      for (const o of orders) {
        prep.preUnserved.push({ orderId: o.id, reason: 'UNREACHABLE', detail: 'Depot node missing' });
      }
      continue;
    }
    const local = new Map(orders.map((o, i) => [o.id, i]));
    const matrix = buildCostMatrix(input.graph, [
      depotNode,
      ...orders.map((o) => input.graph.indexOf(o.nodeId)!),
    ], filter);
    groups.push({
      depotId: depot.id,
      depotNode,
      orders,
      vehicles,
      matrix,
      deps: orders.map((o) => o.dependsOn.map((d) => local.get(d)!)),
      weights: prep.weights,
      norm: prep.norm,
      stamp: new Int32Array(orders.length),
      pos: new Int32Array(orders.length),
      stampCounter: { value: 0 },
    });
  }
  return groups;
}

function solveGroup(
  ctx: GroupContext,
  strategy: Strategy,
  deadline: Deadline,
  counters: ImproveCounters,
  warnings: string[],
): { state: RouteState; unserved: Unserved[] } {
  const stop = () => deadline.state() !== 'ok';
  const queue = ctx.orders.map((_, i) => i); // already in priority-topological order
  const baseline = emptyState(ctx);
  const baselineUnserved = nearestNeighborFirstFit(ctx, baseline, stop);
  if (strategy === 'baseline') return { state: baseline, unserved: baselineUnserved };

  const built = emptyState(ctx);
  let unserved = cheapestInsertion(ctx, built, queue, stop);
  let state = built;
  // Start from the better construction so the optimized plan is never worse than baseline.
  const servedPriority = (s: Unserved[]) => s.reduce((t, u) => t + ctx.orders[u.order]!.priority, 0);
  const betterBaseline =
    servedPriority(baselineUnserved) < servedPriority(unserved) ||
    (servedPriority(baselineUnserved) === servedPriority(unserved) &&
      totalScore(baseline) < totalScore(built));
  if (betterBaseline) {
    state = cloneState(baseline);
    unserved = baselineUnserved;
    warnings.push(`Depot ${ctx.depotId}: started improvement from the baseline construction`);
  }

  for (let round = 0; round < 10 && !stop(); round++) {
    let changed = reassignTrips(ctx, state, counters);
    changed = twoOptRoutes(ctx, state, counters, stop) || changed;
    changed = relocate(ctx, state, counters, stop) || changed;
    // Improvements may free capacity: retry orders that failed only for lack of room.
    const retry = unserved
      .filter((u) => u.reason === 'INSUFFICIENT_FLEET' || u.reason === 'DEPENDENCY_UNSERVED')
      .map((u) => u.order)
      .sort((a, b) => a - b);
    if (retry.length > 0 && !stop()) {
      const keep = unserved.filter((u) => !retry.includes(u.order));
      const again = cheapestInsertion(ctx, state, retry, stop);
      if (again.length < retry.length) changed = true;
      unserved = [...keep, ...again];
    }
    if (!changed) break;
  }
  return { state, unserved };
}

/** Shared pipeline for the optimized planner and the baseline (PRD §09 planning pipeline). */
function plan(
  input: PlanningInput,
  options: SolveOptions,
  strategy: Strategy,
): SolveResult<PlanSolution> {
  const deadline = new Deadline(options.deadlineMs, options.signal);
  const warnings: string[] = [];
  const counters: ImproveCounters = { evaluations: 0, twoOptMoves: 0, relocateMoves: 0, reassignments: 0 };
  const algorithm = strategy === 'optimized' ? OPTIMIZED_ALGORITHM : BASELINE_ALGORITHM;
  const algorithmVersion = options.algorithmVersion ?? ALGORITHM_VERSION;

  try {
    const prep = prepare(input);
    if (prep.cycle) {
      const violation: Violation = {
        code: 'DEPENDENCY_CYCLE',
        message: `Order dependencies contain a cycle: ${prep.cycle.join(' → ')}`,
        details: { cycle: prep.cycle },
      };
      return {
        status: 'INFEASIBLE',
        solution: null,
        objective: null,
        violations: [violation],
        metrics: { elapsedMs: deadline.elapsedMs },
        warnings,
      };
    }

    const tMatrix = performance.now();
    const groups = buildGroups(input, prep);
    const matrixMs = performance.now() - tMatrix;

    const filter = { avoid: input.avoid ?? [] };
    const depotNode = new Map(input.depots.map((d) => [d.id, d.nodeId]));
    const routes: PlannedRoute[] = [];
    const unserved: UnservedOrder[] = [...prep.preUnserved];
    const tSolve = performance.now();
    for (const ctx of groups) {
      const { state, unserved: groupUnserved } = solveGroup(ctx, strategy, deadline, counters, warnings);
      state.routes.forEach((seq, v) => {
        if (seq.length === 0) return;
        const vehicle = ctx.vehicles[v]!;
        routes.push(
          expandRoute(input.graph, filter, vehicle, depotNode.get(ctx.depotId)!, seq.map((i) => ctx.orders[i]!)),
        );
      });
      for (const u of groupUnserved) unserved.push({ orderId: ctx.orders[u.order]!.id, reason: u.reason });
    }
    const solveMs = performance.now() - tSolve;

    const solution: PlanSolution = { algorithm, algorithmVersion, routes, unserved, normalization: prep.norm };
    const violations = validatePlan(input, solution);
    const objective = computeObjective(
      routes,
      unserved.map((u) => u.orderId),
      prep.orderById,
      prep.weights,
      prep.norm,
    );
    const state = deadline.state();
    const status =
      violations.length > 0
        ? 'NO_SOLUTION_FOUND'
        : state === 'cancelled'
          ? 'CANCELLED'
          : state === 'timeout'
            ? 'TIMEOUT'
            : 'FEASIBLE';
    if (state === 'timeout') warnings.push('Deadline reached; returning the best validated candidate');
    return {
      status,
      // A candidate that fails validation is never returned as a solution.
      solution: violations.length > 0 ? null : solution,
      objective: violations.length > 0 ? null : objective,
      violations,
      metrics: {
        elapsedMs: deadline.elapsedMs,
        matrixMs,
        solveMs,
        groups: groups.length,
        routes: routes.length,
        served: input.orders.length - unserved.length,
        unserved: unserved.length,
        ...counters,
      },
      warnings,
    };
  } catch (error) {
    return {
      status: 'ERROR',
      solution: null,
      objective: null,
      violations: [],
      metrics: { elapsedMs: deadline.elapsedMs },
      warnings: [error instanceof Error ? error.message : String(error)],
    };
  }
}

/** Optimized planner: insertion → trip assignment → 2-opt/relocate → validation. */
export function planDeliveries(input: PlanningInput, options: SolveOptions = {}) {
  return plan(input, options, 'optimized');
}

/** Baseline planner (nearest neighbour + first fit) on identical inputs, for comparison. */
export function planBaseline(input: PlanningInput, options: SolveOptions = {}) {
  return plan(input, options, 'baseline');
}

export { compareCandidates };
