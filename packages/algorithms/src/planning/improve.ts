import { hungarian } from '../assignment/hungarian.js';
import { evaluateRoute, type GroupContext } from './context.js';
import type { RouteState } from './construct.js';

const EPS = 1e-9;

export interface ImproveCounters {
  evaluations: number;
  twoOptMoves: number;
  relocateMoves: number;
  reassignments: number;
}

/**
 * Directed, constraint-aware 2-opt on every route: reverse a segment, keep it only when the
 * route stays feasible and its score strictly improves. Never worsens a route (AC-09).
 */
export function twoOptRoutes(
  ctx: GroupContext,
  state: RouteState,
  counters: ImproveCounters,
  shouldStop: () => boolean,
): boolean {
  let any = false;
  for (let v = 0; v < ctx.vehicles.length; v++) {
    let seq = state.routes[v]!;
    let improved = true;
    while (improved && !shouldStop()) {
      improved = false;
      outer: for (let i = 0; i < seq.length - 1; i++) {
        for (let j = i + 1; j < seq.length; j++) {
          const candidate = [...seq.slice(0, i), ...seq.slice(i, j + 1).reverse(), ...seq.slice(j + 1)];
          counters.evaluations++;
          const ev = evaluateRoute(ctx, ctx.vehicles[v]!, candidate);
          if (ev.feasible && ev.score < state.evals[v]!.score - EPS) {
            seq = candidate;
            state.routes[v] = seq;
            state.evals[v] = ev;
            counters.twoOptMoves++;
            improved = true;
            any = true;
            break outer;
          }
        }
      }
    }
  }
  return any;
}

/**
 * Relocate (or-opt of length 1): move one order to another position on the same or another
 * route when the combined score of the affected routes strictly decreases. Emptying a route
 * saves that vehicle's fixed cost.
 */
export function relocate(
  ctx: GroupContext,
  state: RouteState,
  counters: ImproveCounters,
  shouldStop: () => boolean,
): boolean {
  let any = false;
  let improved = true;
  while (improved && !shouldStop()) {
    improved = false;
    search: for (let a = 0; a < ctx.vehicles.length; a++) {
      const from = state.routes[a]!;
      for (let i = 0; i < from.length; i++) {
        const order = from[i]!;
        const without = [...from.slice(0, i), ...from.slice(i + 1)];
        counters.evaluations++;
        const evA = evaluateRoute(ctx, ctx.vehicles[a]!, without);
        if (!evA.feasible) continue; // a dependent stays behind; removal is not allowed
        for (let b = 0; b < ctx.vehicles.length; b++) {
          if (shouldStop()) return any;
          const base = a === b ? without : state.routes[b]!;
          for (let p = 0; p <= base.length; p++) {
            if (a === b && p === i) continue;
            const candidate = [...base.slice(0, p), order, ...base.slice(p)];
            counters.evaluations++;
            const evB = evaluateRoute(ctx, ctx.vehicles[b]!, candidate);
            if (!evB.feasible) continue;
            const before = a === b ? state.evals[a]!.score : state.evals[a]!.score + state.evals[b]!.score;
            const after = a === b ? evB.score : evA.score + evB.score;
            if (after < before - EPS) {
              if (a !== b) {
                state.routes[a] = without;
                state.evals[a] = evA;
              }
              state.routes[b] = candidate;
              state.evals[b] = evB;
              counters.relocateMoves++;
              improved = true;
              any = true;
              break search;
            }
          }
        }
      }
    }
  }
  return any;
}

/**
 * Trip assignment (PRD FR-09): treat each non-empty route as a prebuilt trip and reassign trips
 * to the depot's vehicles with the Hungarian algorithm, minimising total score over feasible
 * (trip, vehicle) pairs. The current assignment is feasible, so the optimum is never worse;
 * the change is applied only when it strictly improves.
 */
export function reassignTrips(ctx: GroupContext, state: RouteState, counters: ImproveCounters): boolean {
  const trips = state.routes
    .map((seq, v) => ({ seq, v }))
    .filter((t) => t.seq.length > 0);
  if (trips.length === 0 || ctx.vehicles.length < 2) return false;
  const evals = trips.map((t) =>
    ctx.vehicles.map((vehicle) => {
      counters.evaluations++;
      return evaluateRoute(ctx, vehicle, t.seq);
    }),
  );
  const cost = evals.map((row) => row.map((ev) => (ev.feasible ? ev.score : Infinity)));
  const result = hungarian(cost);
  if (result.unassignedRows.length > 0) return false;
  const current = trips.reduce((s, t) => s + state.evals[t.v]!.score, 0);
  if (result.cost >= current - EPS) return false;
  const routes: number[][] = ctx.vehicles.map(() => []);
  const newEvals = ctx.vehicles.map((v) => evaluateRoute(ctx, v, []));
  trips.forEach((t, r) => {
    const c = result.rowToCol[r]!;
    routes[c] = t.seq;
    newEvals[c] = evals[r]![c]!;
  });
  state.routes = routes;
  state.evals = newEvals;
  counters.reassignments++;
  return true;
}
