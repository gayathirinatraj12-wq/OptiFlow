import type { ObjectiveWeights, ReasonCode } from '@optiflow/contracts';
import type { CostMatrix } from '../routing/cost-matrix.js';
import { computeSchedule } from '../scheduling/schedule.js';
import { routeCostMinor, weightedScore } from './objective.js';
import type { ObjectiveNormalization, PlanningOrder, PlanningVehicle } from './types.js';

/**
 * Everything needed to evaluate routes for one depot. Orders are addressed by local index
 * `i`, which is matrix point `i + 1`; matrix point 0 is the depot.
 */
export interface GroupContext {
  depotId: string;
  depotNode: number;
  orders: readonly PlanningOrder[];
  vehicles: readonly PlanningVehicle[];
  matrix: CostMatrix;
  /** Local indices of each order's dependencies (all within this group). */
  deps: readonly (readonly number[])[];
  weights: ObjectiveWeights;
  norm: ObjectiveNormalization;
  /** Scratch space for dependency checks (stamp technique avoids per-call allocation). */
  stamp: Int32Array;
  pos: Int32Array;
  stampCounter: { value: number };
}

export interface RouteEval {
  feasible: boolean;
  reason?: ReasonCode;
  distanceM: number;
  durationSec: number;
  latenessSec: number;
  costMinor: number;
  weightG: number;
  volumeCm3: number;
  /** Weighted-score contribution of this route (0 for an empty route). */
  score: number;
}

const EMPTY: RouteEval = {
  feasible: true,
  distanceM: 0,
  durationSec: 0,
  latenessSec: 0,
  costMinor: 0,
  weightG: 0,
  volumeCm3: 0,
  score: 0,
};

function infeasible(reason: ReasonCode): RouteEval {
  return { ...EMPTY, feasible: false, reason, score: Infinity };
}

export function hasEquipment(vehicle: PlanningVehicle, order: PlanningOrder): boolean {
  return order.requiredEquipment.every((e) => vehicle.equipment.includes(e));
}

/**
 * Constructor-side route evaluation in O(route length): equipment, capacity, dependency order,
 * reachability, time windows and shift, then distance/cost/lateness/score. The independent
 * validator re-checks published plans without using this code.
 */
export function evaluateRoute(
  ctx: GroupContext,
  vehicle: PlanningVehicle,
  seq: readonly number[],
  options: { ignoreDeps?: boolean } = {},
): RouteEval {
  if (seq.length === 0) return EMPTY;
  let weightG = 0;
  let volumeCm3 = 0;
  for (const i of seq) {
    const o = ctx.orders[i]!;
    if (!hasEquipment(vehicle, o)) return infeasible('EQUIPMENT');
    weightG += o.weightG;
    volumeCm3 += o.volumeCm3;
  }
  if (weightG > vehicle.capacity.weightG || volumeCm3 > vehicle.capacity.volumeCm3) {
    return infeasible('CAPACITY');
  }
  if (!options.ignoreDeps) {
    const s = ++ctx.stampCounter.value;
    seq.forEach((i, k) => {
      ctx.stamp[i] = s;
      ctx.pos[i] = k;
    });
    for (let k = 0; k < seq.length; k++) {
      for (const d of ctx.deps[seq[k]!]!) {
        if (ctx.stamp[d] !== s || ctx.pos[d]! >= k) return infeasible('DEPENDENCY_ORDER');
      }
    }
  }
  const size = ctx.matrix.size;
  const legSec = new Array<number>(seq.length + 1);
  let distanceM = 0;
  let prev = 0;
  for (let k = 0; k <= seq.length; k++) {
    const next = k < seq.length ? seq[k]! + 1 : 0;
    legSec[k] = ctx.matrix.time[prev * size + next]!;
    distanceM += ctx.matrix.dist[prev * size + next]!;
    prev = next;
  }
  if (!Number.isFinite(distanceM)) return infeasible('UNREACHABLE');
  const schedule = computeSchedule(
    {
      startTime: vehicle.shiftStart,
      shiftEnd: vehicle.shiftEnd,
      stops: seq.map((i) => {
        const o = ctx.orders[i]!;
        return {
          earliest: o.earliest,
          latest: o.latest,
          hard: o.hardWindow,
          serviceSec: o.serviceSec,
        };
      }),
      legSec,
    },
    true,
  );
  if (!schedule.feasible) return infeasible(schedule.violations[0]!.code);
  const costMinor = routeCostMinor(distanceM, vehicle);
  return {
    feasible: true,
    distanceM,
    durationSec: schedule.durationSec,
    latenessSec: schedule.latenessSec,
    costMinor,
    weightG,
    volumeCm3,
    score: weightedScore(distanceM, costMinor, schedule.latenessSec, ctx.weights, ctx.norm),
  };
}
