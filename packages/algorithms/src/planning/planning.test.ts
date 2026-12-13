import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generateScenario } from '../benchmarks/scenario.js';
import { validatePlan } from '../validation/validate-plan.js';
import { compareCandidates } from './objective.js';
import { planBaseline, planDeliveries } from './planner.js';
import type { PlanningInput, PlanSolution } from './types.js';

function servedIds(s: PlanSolution): string[] {
  return s.routes.flatMap((r) => r.stops.map((x) => x.orderId));
}

function assertWellFormed(input: PlanningInput, s: PlanSolution) {
  // AC-08: each order served exactly once or reported unserved with a reason.
  const served = servedIds(s);
  expect(new Set(served).size).toBe(served.length);
  const unserved = s.unserved.map((u) => u.orderId);
  expect(new Set([...served, ...unserved]).size).toBe(input.orders.length);
  expect(served.length + unserved.length).toBe(input.orders.length);
  for (const u of s.unserved) expect(u.reason).toBeTruthy();
  const depots = new Map(input.depots.map((d) => [d.id, d.nodeId]));
  const vehicles = new Map(input.vehicles.map((v) => [v.id, v]));
  const orders = new Map(input.orders.map((o) => [o.id, o]));
  for (const r of s.routes) {
    const v = vehicles.get(r.vehicleId)!;
    // AC-08: starts and ends at the configured depot.
    expect(r.legs[0]!.nodes[0]).toBe(depots.get(v.depotId));
    expect(r.legs.at(-1)!.nodes.at(-1)).toBe(depots.get(v.depotId));
    // AC-11: capacity in both dimensions.
    const w = r.stops.reduce((t, x) => t + orders.get(x.orderId)!.weightG, 0);
    const vol = r.stops.reduce((t, x) => t + orders.get(x.orderId)!.volumeCm3, 0);
    expect(w).toBeLessThanOrEqual(v.capacity.weightG);
    expect(vol).toBeLessThanOrEqual(v.capacity.volumeCm3);
    // AC-16: hard windows.
    for (const stop of r.stops) {
      expect(stop.serviceStart).toBeLessThanOrEqual(orders.get(stop.orderId)!.latest + 1e-6);
    }
  }
  expect(validatePlan(input, s)).toEqual([]);
}

describe('planDeliveries / planBaseline', () => {
  it('produce validated plans; optimized is never worse than baseline (AC-08, AC-09, AC-11)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), (seed) => {
        const { input } = generateScenario({
          seed,
          rows: 8,
          cols: 8,
          depots: 2,
          vehiclesPerDepot: 2,
          orders: 18,
          islandShare: 0.05,
        });
        const base = planBaseline(input);
        const opt = planDeliveries(input);
        expect(base.status).toBe('FEASIBLE');
        expect(opt.status).toBe('FEASIBLE');
        assertWellFormed(input, base.solution!);
        assertWellFormed(input, opt.solution!);
        expect(
          compareCandidates(
            { feasible: true, objective: opt.objective },
            { feasible: true, objective: base.objective },
          ),
        ).toBeLessThanOrEqual(1e-9);
      }),
      { numRuns: 25 },
    );
  });

  it('AC-10: unreachable stops are reported with a reason, not dropped', () => {
    const { input } = generateScenario({ seed: 3, rows: 6, cols: 6, orders: 12, islandShare: 0.4 });
    const r = planDeliveries(input);
    const islandOrders = input.orders.filter((o) => o.nodeId.startsWith('island')).map((o) => o.id);
    expect(islandOrders.length).toBeGreaterThan(0);
    for (const id of islandOrders) {
      expect(r.solution!.unserved).toContainEqual(expect.objectContaining({ orderId: id, reason: 'UNREACHABLE' }));
    }
  });

  it('AC-13: an insufficient fleet yields explicit unserved orders with reasons', () => {
    const { input } = generateScenario({ seed: 9, rows: 8, cols: 8, depots: 1, vehiclesPerDepot: 1, orders: 80 });
    const r = planDeliveries(input);
    expect(r.status).toBe('FEASIBLE');
    expect(r.solution!.unserved.length).toBeGreaterThan(0);
    const reasons = new Set(r.solution!.unserved.map((u) => u.reason));
    expect([...reasons].every((x) => x.length > 0)).toBe(true);
    expect(reasons.has('INSUFFICIENT_FLEET') || reasons.has('CAPACITY') || reasons.has('SHIFT')).toBe(true);
    assertWellFormed(input, r.solution!);
  });

  it('excludes unavailable vehicles and unreserved orders', () => {
    const { input } = generateScenario({ seed: 4, rows: 6, cols: 6, depots: 1, vehiclesPerDepot: 2, orders: 6 });
    const vehicles = input.vehicles.map((v, i) => ({ ...v, available: i !== 0 }));
    const orders = input.orders.map((o, i) => ({ ...o, reserved: i !== 0 }));
    const r = planDeliveries({ ...input, vehicles, orders });
    expect(r.solution!.routes.every((x) => x.vehicleId !== vehicles[0]!.id)).toBe(true);
    expect(r.solution!.unserved).toContainEqual(expect.objectContaining({ orderId: orders[0]!.id, reason: 'NO_STOCK' }));
  });

  it('honours dependencies and blocks planning on a dependency cycle (AC-15)', () => {
    const { input } = generateScenario({ seed: 5, rows: 6, cols: 6, depots: 1, vehiclesPerDepot: 2, orders: 6 });
    const wide = input.orders.map((o) => ({ ...o, earliest: o.earliest - 8 * 3600, latest: o.latest + 8 * 3600 }));
    const chained = wide.map((o, i) => (i === 2 ? { ...o, dependsOn: [wide[1]!.id] } : o));
    const ok = planDeliveries({ ...input, orders: chained });
    const route = ok.solution!.routes.find((r) => r.stops.some((s) => s.orderId === chained[2]!.id));
    if (route) {
      const ids = route.stops.map((s) => s.orderId);
      expect(ids.indexOf(chained[1]!.id)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(chained[1]!.id)).toBeLessThan(ids.indexOf(chained[2]!.id));
    }
    const cyclic = wide.map((o, i) =>
      i === 0 ? { ...o, dependsOn: [wide[1]!.id] } : i === 1 ? { ...o, dependsOn: [wide[0]!.id] } : o,
    );
    const blocked = planDeliveries({ ...input, orders: cyclic });
    expect(blocked.status).toBe('INFEASIBLE');
    expect(blocked.solution).toBeNull();
    expect(blocked.violations[0]!.code).toBe('DEPENDENCY_CYCLE');
    expect((blocked.violations[0]!.details as { cycle: string[] }).cycle).toEqual(
      expect.arrayContaining([wide[0]!.id, wide[1]!.id]),
    );
  });

  it('returns TIMEOUT with a validated candidate when the deadline is exhausted', () => {
    const { input } = generateScenario({ seed: 6, rows: 8, cols: 8, orders: 30 });
    const r = planDeliveries(input, { deadlineMs: 0 });
    expect(r.status).toBe('TIMEOUT');
    expect(r.solution).not.toBeNull();
    assertWellFormed(input, r.solution!);
  });

  it('plans 100 orders / 20 vehicles within the 30 s budget', () => {
    const { input } = generateScenario({ seed: 2026, rows: 30, cols: 30, depots: 4, vehiclesPerDepot: 5, orders: 100 });
    const r = planDeliveries(input, { deadlineMs: 30_000 });
    expect(['FEASIBLE', 'TIMEOUT']).toContain(r.status);
    expect(r.metrics.elapsedMs).toBeLessThan(35_000);
    assertWellFormed(input, r.solution!);
    // Guard against vacuous passes: a reasonable share must actually be served.
    expect(servedIds(r.solution!).length).toBeGreaterThanOrEqual(70);
    expect(r.solution!.routes.length).toBeGreaterThan(1);
    const base = planBaseline(input);
    expect(
      compareCandidates(
        { feasible: true, objective: r.objective },
        { feasible: true, objective: base.objective },
      ),
    ).toBeLessThanOrEqual(1e-9);
  }, 60_000);
});

describe('validatePlan and ranking (AC-07, AC-11, AC-24)', () => {
  const { input } = generateScenario({ seed: 12, rows: 8, cols: 8, depots: 1, vehiclesPerDepot: 3, orders: 15 });
  const good = planDeliveries(input).solution!;
  const clone = () => structuredClone(good) as PlanSolution;

  it('detects an overloaded vehicle', () => {
    const tampered = clone();
    const vehicles = input.vehicles.map((v) => ({ ...v, capacity: { weightG: 1, volumeCm3: 1 } }));
    expect(validatePlan({ ...input, vehicles }, tampered).map((v) => v.code)).toContain('CAPACITY');
  });

  it('detects a closed edge used in a route', () => {
    const route = good.routes.find((r) => r.legs.some((l) => l.nodes.length > 1))!;
    const leg = route.legs.find((l) => l.nodes.length > 1)!;
    const [a, b] = [leg.nodes[0]!, leg.nodes[1]!];
    const edges = input.graph;
    // Close every a→b edge by rebuilding the input graph with those edges disabled.
    const nodes = edges.nodeIds.map((id, i) => ({ id, lat: edges.lat[i]!, lng: edges.lng[i]! }));
    const raw = Array.from({ length: edges.edgeCount }, (_, e) => ({
      from: edges.nodeIds[edges.edgeFrom[e]!]!,
      to: edges.nodeIds[edges.edgeTo[e]!]!,
      distanceM: edges.distanceM[e]!,
      travelSec: edges.travelSec[e]!,
      disabled: edges.nodeIds[edges.edgeFrom[e]!] === a && edges.nodeIds[edges.edgeTo[e]!] === b,
    }));
    return import('../graph/graph.js').then(({ Graph }) => {
      const closed = Graph.build(nodes, raw);
      expect(validatePlan({ ...input, graph: closed }, clone()).map((v) => v.code)).toContain('ILLEGAL_EDGE');
    });
  });

  it('detects a duplicated order and a silently dropped order', () => {
    const dup = clone();
    const r0 = dup.routes[0]!;
    r0.stops.push(r0.stops[0]!);
    expect(validatePlan(input, dup).map((v) => v.code)).toContain('DUPLICATE_SERVICE');
    const dropped = clone();
    dropped.unserved = [];
    dropped.routes = [];
    expect(validatePlan(input, dropped).map((v) => v.code)).toContain('DUPLICATE_SERVICE');
  });

  it('detects a late arrival against a hard window', () => {
    const tight = input.orders.map((o) => ({ ...o, latest: o.earliest - 1 }));
    expect(validatePlan({ ...input, orders: tight }, clone()).map((v) => v.code)).toContain('WINDOW');
  });

  it('never ranks an infeasible candidate above a feasible one, however short', () => {
    const feasible = { feasible: true, objective: { unservedPriority: 50, distanceM: 1e9, operatingCostMinor: 1e9, latenessSec: 0, weightedScore: 1e6 } };
    const shorter = { feasible: false, objective: { unservedPriority: 0, distanceM: 1, operatingCostMinor: 1, latenessSec: 0, weightedScore: 0 } };
    expect(compareCandidates(feasible, shorter)).toBeLessThan(0);
    expect([shorter, feasible].sort(compareCandidates)[0]).toBe(feasible);
  });
});
