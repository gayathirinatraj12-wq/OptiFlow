import type { EdgeFilter, Graph } from '../graph/graph.js';
import { dijkstra } from '../graph/shortest-path.js';
import { computeSchedule } from '../scheduling/schedule.js';
import { routeCostMinor } from './objective.js';
import type { PlannedLeg, PlannedRoute, PlanningOrder, PlanningVehicle } from './types.js';

/**
 * Expands a route (depot → orders → depot) into concrete road paths and timings. Each leg is a
 * time-shortest path with the same filter used to build the cost matrix, so leg costs equal the
 * matrix entries the optimizer used.
 */
export function expandRoute(
  graph: Graph,
  filter: EdgeFilter,
  vehicle: PlanningVehicle,
  depotNodeId: string,
  orders: readonly PlanningOrder[],
): PlannedRoute {
  const nodeIds = [depotNodeId, ...orders.map((o) => o.nodeId), depotNodeId];
  const legs: PlannedLeg[] = [];
  for (let k = 0; k + 1 < nodeIds.length; k++) {
    const from = graph.indexOf(nodeIds[k]!)!;
    const to = graph.indexOf(nodeIds[k + 1]!)!;
    const path = dijkstra(graph, from, to, { weight: 'time', filter });
    legs.push({
      nodes: path.nodes.map((i) => graph.nodeIds[i]!),
      distanceM: path.distanceM,
      durationSec: path.durationSec,
    });
  }
  const schedule = computeSchedule({
    startTime: vehicle.shiftStart,
    shiftEnd: vehicle.shiftEnd,
    stops: orders.map((o) => ({
      earliest: o.earliest,
      latest: o.latest,
      hard: o.hardWindow,
      serviceSec: o.serviceSec,
    })),
    legSec: legs.map((l) => l.durationSec),
  });
  const distanceM = legs.reduce((s, l) => s + l.distanceM, 0);
  return {
    vehicleId: vehicle.id,
    depotId: vehicle.depotId,
    depotNodeId,
    startTime: vehicle.shiftStart,
    endTime: schedule.endTime,
    stops: orders.map((o, k) => {
      const t = schedule.timings[k]!;
      return {
        orderId: o.id,
        nodeId: o.nodeId,
        arrival: t.arrival,
        serviceStart: t.serviceStart,
        departure: t.departure,
        lateSec: t.lateSec,
      };
    }),
    legs,
    distanceM,
    durationSec: schedule.durationSec,
    loadWeightG: orders.reduce((s, o) => s + o.weightG, 0),
    loadVolumeCm3: orders.reduce((s, o) => s + o.volumeCm3, 0),
    costMinor: routeCostMinor(distanceM, vehicle),
    latenessSec: schedule.latenessSec,
  };
}
