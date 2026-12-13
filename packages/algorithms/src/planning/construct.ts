import type { ReasonCode } from '@optiflow/contracts';
import { evaluateRoute, hasEquipment, type GroupContext, type RouteEval } from './context.js';

export interface RouteState {
  /** routes[v] = local order indices served by ctx.vehicles[v], in visiting order. */
  routes: number[][];
  evals: RouteEval[];
  served: Uint8Array;
}

export interface Unserved {
  order: number;
  reason: ReasonCode;
}

export function emptyState(ctx: GroupContext): RouteState {
  return {
    routes: ctx.vehicles.map(() => []),
    evals: ctx.vehicles.map((v) => evaluateRoute(ctx, v, [])),
    served: new Uint8Array(ctx.orders.length),
  };
}

export function cloneState(s: RouteState): RouteState {
  return { routes: s.routes.map((r) => [...r]), evals: [...s.evals], served: s.served.slice() };
}

export function totalScore(s: RouteState): number {
  return s.evals.reduce((sum, e) => sum + e.score, 0);
}

/** Explains why order `i` cannot be served in the current state (AC-10, AC-13). */
export function diagnose(ctx: GroupContext, state: RouteState, i: number): ReasonCode {
  const order = ctx.orders[i]!;
  if (ctx.vehicles.length === 0) return 'NO_ELIGIBLE_VEHICLE';
  if (ctx.deps[i]!.some((d) => state.served[d] === 0)) return 'DEPENDENCY_UNSERVED';
  const size = ctx.matrix.size;
  const p = i + 1;
  if (!Number.isFinite(ctx.matrix.time[p]!) || !Number.isFinite(ctx.matrix.time[p * size]!)) {
    return 'UNREACHABLE';
  }
  const equipped = ctx.vehicles.filter((v) => hasEquipment(v, order));
  if (equipped.length === 0) return 'EQUIPMENT';
  const fitting = equipped.filter(
    (v) => order.weightG <= v.capacity.weightG && order.volumeCm3 <= v.capacity.volumeCm3,
  );
  if (fitting.length === 0) return 'CAPACITY';
  let firstReason: ReasonCode | undefined;
  for (const v of fitting) {
    const alone = evaluateRoute(ctx, v, [i], { ignoreDeps: true });
    if (alone.feasible) return 'INSUFFICIENT_FLEET';
    firstReason ??= alone.reason;
  }
  return firstReason ?? 'NO_ELIGIBLE_VEHICLE';
}

/**
 * Cheapest feasible insertion (PRD FR-07/FR-09): each order, in the given (priority- and
 * dependency-respecting) sequence, goes to the vehicle and position with the smallest increase
 * in weighted score among all feasible placements. Orders with dependencies are only placed
 * after their dependencies on the same route. O(n² · V) evaluations of O(n) each, worst case.
 */
export function cheapestInsertion(
  ctx: GroupContext,
  state: RouteState,
  queue: readonly number[],
  shouldStop: () => boolean,
): Unserved[] {
  const unserved: Unserved[] = [];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    if (shouldStop()) {
      for (let r = q; r < queue.length; r++) unserved.push({ order: queue[r]!, reason: 'TIMEOUT' });
      break;
    }
    const deps = ctx.deps[i]!;
    let best: { v: number; seq: number[]; ev: RouteEval; delta: number } | null = null;
    for (let v = 0; v < ctx.vehicles.length; v++) {
      const seq = state.routes[v]!;
      let minPos = 0;
      let depsHere = true;
      for (const d of deps) {
        const at = seq.indexOf(d);
        if (at < 0) {
          depsHere = false;
          break;
        }
        minPos = Math.max(minPos, at + 1);
      }
      if (!depsHere) continue;
      for (let p = minPos; p <= seq.length; p++) {
        const candidate = [...seq.slice(0, p), i, ...seq.slice(p)];
        const ev = evaluateRoute(ctx, ctx.vehicles[v]!, candidate);
        if (!ev.feasible) continue;
        const delta = ev.score - state.evals[v]!.score;
        if (!best || delta < best.delta - 1e-12) best = { v, seq: candidate, ev, delta };
      }
    }
    if (best) {
      state.routes[best.v] = best.seq;
      state.evals[best.v] = best.ev;
      state.served[i] = 1;
    } else {
      unserved.push({ order: i, reason: diagnose(ctx, state, i) });
    }
  }
  return unserved;
}

/**
 * Baseline (PRD §01): nearest neighbour with first fit. Vehicles are filled one at a time;
 * each repeatedly appends the nearest (by travel time) unserved order that keeps the route
 * feasible, then returns to the depot.
 */
export function nearestNeighborFirstFit(
  ctx: GroupContext,
  state: RouteState,
  shouldStop: () => boolean,
): Unserved[] {
  const size = ctx.matrix.size;
  const n = ctx.orders.length;
  for (let v = 0; v < ctx.vehicles.length && !shouldStop(); v++) {
    const vehicle = ctx.vehicles[v]!;
    const seq = state.routes[v]!;
    for (;;) {
      if (shouldStop()) break;
      const last = seq.length === 0 ? 0 : seq[seq.length - 1]! + 1;
      const candidates: number[] = [];
      for (let i = 0; i < n; i++) {
        if (state.served[i] === 0 && ctx.deps[i]!.every((d) => seq.includes(d))) candidates.push(i);
      }
      candidates.sort(
        (a, b) => ctx.matrix.time[last * size + a + 1]! - ctx.matrix.time[last * size + b + 1]! || a - b,
      );
      let appended = false;
      for (const i of candidates) {
        const ev = evaluateRoute(ctx, vehicle, [...seq, i]);
        if (ev.feasible) {
          seq.push(i);
          state.evals[v] = ev;
          state.served[i] = 1;
          appended = true;
          break;
        }
      }
      if (!appended) break;
    }
  }
  const unserved: Unserved[] = [];
  for (let i = 0; i < n; i++) {
    if (state.served[i] === 0) {
      unserved.push({ order: i, reason: shouldStop() ? 'TIMEOUT' : diagnose(ctx, state, i) });
    }
  }
  return unserved;
}
