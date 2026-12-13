import type { ObjectiveValue, ObjectiveWeights } from '@optiflow/contracts';
import type { ObjectiveNormalization, PlanningOrder, PlannedRoute } from './types.js';

/**
 * PRD §05 objective, lexicographic:
 *   1. minimise the priority-weighted count of unserved orders;
 *   2. minimise w_d·distance/D₀ + w_c·cost/C₀ + w_l·lateness/L₀ (soft-window lateness only).
 * D₀, C₀, L₀ normalise the terms to comparable scales and are shared by every candidate built
 * from the same input, so baseline and optimized scores are directly comparable.
 */
export function weightedScore(
  distanceM: number,
  costMinor: number,
  latenessSec: number,
  weights: ObjectiveWeights,
  norm: ObjectiveNormalization,
): number {
  return (
    (weights.distance * distanceM) / norm.distanceM +
    (weights.cost * costMinor) / norm.costMinor +
    (weights.lateness * latenessSec) / norm.latenessSec
  );
}

export function routeCostMinor(
  distanceM: number,
  vehicle: { costPerKmMinor: number; fixedCostMinor: number },
): number {
  return Math.round(vehicle.fixedCostMinor + (vehicle.costPerKmMinor * distanceM) / 1000);
}

export function computeObjective(
  routes: readonly PlannedRoute[],
  unservedIds: readonly string[],
  orders: ReadonlyMap<string, PlanningOrder>,
  weights: ObjectiveWeights,
  norm: ObjectiveNormalization,
): ObjectiveValue {
  let distanceM = 0;
  let operatingCostMinor = 0;
  let latenessSec = 0;
  for (const r of routes) {
    distanceM += r.distanceM;
    operatingCostMinor += r.costMinor;
    latenessSec += r.latenessSec;
  }
  const unservedPriority = unservedIds.reduce((s, id) => s + (orders.get(id)?.priority ?? 0), 0);
  return {
    unservedPriority,
    distanceM,
    operatingCostMinor,
    latenessSec,
    weightedScore: weightedScore(distanceM, operatingCostMinor, latenessSec, weights, norm),
  };
}

export interface RankedCandidate {
  feasible: boolean;
  objective: ObjectiveValue | null;
}

/**
 * Orders candidates best-first. A candidate that failed validation always ranks below a
 * feasible one, however short it is (AC-24). Returns < 0 when `a` is better.
 */
export function compareCandidates(a: RankedCandidate, b: RankedCandidate): number {
  if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
  if (!a.objective || !b.objective) return a.objective ? -1 : b.objective ? 1 : 0;
  if (a.objective.unservedPriority !== b.objective.unservedPriority) {
    return a.objective.unservedPriority - b.objective.unservedPriority;
  }
  return a.objective.weightedScore - b.objective.weightedScore;
}
