import type { ReasonCode, Violation } from '@optiflow/contracts';
import type { PlanningInput, PlanSolution } from '../planning/types.js';

const TOL = 1e-6;
const near = (a: number, b: number) => Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Independent feasibility validator (PRD §05, §09). It shares no code with the constructors:
 * it re-derives every leg from raw graph edges, recomputes the timeline from the PRD formulas
 * and checks every hard constraint. A candidate with any violation must not be published or
 * ranked above a feasible one (AC-24).
 *
 * Checks: vehicle existence/availability/uniqueness; depot start and end (AC-08); each order
 * served exactly once or reported unserved, never silently dropped (AC-08, AC-10); stock
 * reserved at the route's depot; equipment; weight and volume capacity (AC-11); legal,
 * contiguous edges (AC-07); reported distances and times; hard windows (AC-16); shift end;
 * dependency order.
 */
export function validatePlan(input: PlanningInput, solution: PlanSolution): Violation[] {
  const violations: Violation[] = [];
  const add = (code: ReasonCode, message: string, extra: Partial<Violation> = {}) =>
    violations.push({ code, message, ...extra });

  const { graph } = input;
  const avoid = new Set(input.avoid ?? []);
  const vehicles = new Map(input.vehicles.map((v) => [v.id, v]));
  const depots = new Map(input.depots.map((d) => [d.id, d]));
  const orders = new Map(input.orders.map((o) => [o.id, o]));
  const servedCount = new Map<string, number>();
  const usedVehicles = new Set<string>();

  const legalEdge = (fromId: string, toId: string) => {
    // Cheapest legal parallel edge by time, scanning raw CSR arrays directly.
    const u = graph.indexOf(fromId);
    const v = graph.indexOf(toId);
    if (u === undefined || v === undefined) return null;
    let best: { time: number; dist: number } | null = null;
    for (let e = graph.offsets[u]!; e < graph.offsets[u + 1]!; e++) {
      if (graph.edgeTo[e] !== v || graph.disabled[e] !== 0) continue;
      const tags = graph.restrictions[e];
      if (tags && tags.some((t) => avoid.has(t))) continue;
      if (!best || graph.travelSec[e]! < best.time) {
        best = { time: graph.travelSec[e]!, dist: graph.distanceM[e]! };
      }
    }
    return best;
  };

  for (const route of solution.routes) {
    const vehicle = vehicles.get(route.vehicleId);
    const ctx = { vehicleId: route.vehicleId };
    if (!vehicle) {
      add('VEHICLE_UNAVAILABLE', `Unknown vehicle ${route.vehicleId}`, ctx);
      continue;
    }
    if (!vehicle.available) add('VEHICLE_UNAVAILABLE', `Vehicle ${vehicle.id} is not available`, ctx);
    if (usedVehicles.has(vehicle.id)) {
      add('DUPLICATE_SERVICE', `Vehicle ${vehicle.id} has more than one route`, ctx);
    }
    usedVehicles.add(vehicle.id);
    if (route.stops.length === 0) continue;

    const depot = depots.get(vehicle.depotId);
    if (!depot || route.depotId !== vehicle.depotId || route.depotNodeId !== depot.nodeId) {
      add('DEPOT', `Route does not use vehicle ${vehicle.id}'s depot`, ctx);
      continue;
    }
    if (route.legs.length !== route.stops.length + 1) {
      add('DEPOT', 'Route must start and end at the depot', ctx);
      continue;
    }

    // Legs: contiguous, legal edges, and correct endpoints.
    const expected = [depot.nodeId, ...route.stops.map((s) => s.nodeId), depot.nodeId];
    const legTimes: number[] = [];
    let totalDist = 0;
    route.legs.forEach((leg, k) => {
      if (leg.nodes[0] !== expected[k] || leg.nodes[leg.nodes.length - 1] !== expected[k + 1]) {
        add(k === 0 || k === route.stops.length ? 'DEPOT' : 'ILLEGAL_EDGE', `Leg ${k} has wrong endpoints`, ctx);
      }
      let t = 0;
      let d = 0;
      for (let i = 0; i + 1 < leg.nodes.length; i++) {
        const edge = legalEdge(leg.nodes[i]!, leg.nodes[i + 1]!);
        if (!edge) {
          add('ILLEGAL_EDGE', `No legal edge ${leg.nodes[i]} → ${leg.nodes[i + 1]}`, ctx);
          t = Infinity;
          break;
        }
        t += edge.time;
        d += edge.dist;
      }
      if (Number.isFinite(t) && (!near(t, leg.durationSec) || !near(d, leg.distanceM))) {
        add('ILLEGAL_EDGE', `Leg ${k} reports cost that does not match its edges`, ctx);
      }
      legTimes.push(t);
      totalDist += d;
    });
    if (!near(totalDist, route.distanceM)) add('ILLEGAL_EDGE', 'Route distance mismatch', ctx);

    // Orders: existence, uniqueness, stock, equipment, capacity, dependencies.
    let weight = 0;
    let volume = 0;
    const positionOnRoute = new Map<string, number>();
    route.stops.forEach((stop, k) => {
      const order = orders.get(stop.orderId);
      if (!order) {
        add('DUPLICATE_SERVICE', `Unknown order ${stop.orderId}`, ctx);
        return;
      }
      const octx = { ...ctx, orderId: order.id };
      servedCount.set(order.id, (servedCount.get(order.id) ?? 0) + 1);
      positionOnRoute.set(order.id, k);
      if (stop.nodeId !== order.nodeId) add('ILLEGAL_EDGE', `Stop node differs from order destination`, octx);
      if (!order.reserved || order.depotId !== vehicle.depotId) {
        add('NO_STOCK', `Order ${order.id} has no stock reserved at depot ${vehicle.depotId}`, octx);
      }
      if (!order.requiredEquipment.every((e) => vehicle.equipment.includes(e))) {
        add('EQUIPMENT', `Vehicle ${vehicle.id} lacks equipment for order ${order.id}`, octx);
      }
      weight += order.weightG;
      volume += order.volumeCm3;
    });
    if (weight > vehicle.capacity.weightG || volume > vehicle.capacity.volumeCm3) {
      add('CAPACITY', `Vehicle ${vehicle.id} overloaded (${weight} g, ${volume} cm³)`, ctx);
    }
    route.stops.forEach((stop, k) => {
      for (const dep of orders.get(stop.orderId)?.dependsOn ?? []) {
        const at = positionOnRoute.get(dep);
        if (at === undefined || at >= k) {
          add('DEPENDENCY_ORDER', `Order ${stop.orderId} is served before dependency ${dep}`, {
            ...ctx,
            orderId: stop.orderId,
          });
        }
      }
    });

    // Timeline recomputed from first principles (FR-11).
    let t = vehicle.shiftStart;
    route.stops.forEach((stop, k) => {
      const order = orders.get(stop.orderId);
      if (!order) return;
      const arrival = t + legTimes[k]!;
      const serviceStart = Math.max(arrival, order.earliest);
      if (order.hardWindow && serviceStart > order.latest + TOL) {
        add('WINDOW', `Order ${order.id} starts after its hard window`, { ...ctx, orderId: order.id });
      }
      const departure = serviceStart + order.serviceSec;
      if (!near(arrival, stop.arrival) || !near(serviceStart, stop.serviceStart) || !near(departure, stop.departure)) {
        add('WINDOW', `Order ${order.id} reports an inconsistent timeline`, { ...ctx, orderId: order.id });
      }
      t = departure;
    });
    const end = t + legTimes[route.stops.length]!;
    if (!(end <= vehicle.shiftEnd + TOL)) add('SHIFT', `Vehicle ${vehicle.id} returns after shift end`, ctx);
    if (!near(route.startTime, vehicle.shiftStart) || (Number.isFinite(end) && !near(route.endTime, end))) {
      add('SHIFT', `Route for ${vehicle.id} reports inconsistent start or end times`, ctx);
    }
    if (!near(route.loadWeightG, weight) || !near(route.loadVolumeCm3, volume)) {
      add('CAPACITY', `Route for ${vehicle.id} reports a load that does not match its orders`, ctx);
    }
  }

  for (const [id, count] of servedCount) {
    if (count > 1) add('DUPLICATE_SERVICE', `Order ${id} is served ${count} times`, { orderId: id });
  }
  const unservedIds = new Set<string>();
  for (const u of solution.unserved) {
    if (!orders.has(u.orderId)) {
      add('DUPLICATE_SERVICE', `Unserved entry for unknown order ${u.orderId}`, { orderId: u.orderId });
    } else if (unservedIds.has(u.orderId)) {
      add('DUPLICATE_SERVICE', `Order ${u.orderId} is listed as unserved twice`, { orderId: u.orderId });
    }
    if (servedCount.has(u.orderId)) {
      add('DUPLICATE_SERVICE', `Order ${u.orderId} is both served and unserved`, { orderId: u.orderId });
    }
    unservedIds.add(u.orderId);
  }
  for (const id of orders.keys()) {
    if (!servedCount.has(id) && !unservedIds.has(id)) {
      add('DUPLICATE_SERVICE', `Order ${id} was dropped without a reason`, { orderId: id });
    }
  }
  return violations;
}
