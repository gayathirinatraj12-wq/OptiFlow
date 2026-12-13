import type { ObjectiveWeights, ReasonCode, UnservedOrder } from '@optiflow/contracts';
import type { Graph } from '../graph/graph.js';

/**
 * Planning snapshot. Times are epoch seconds; quantities are integer base units.
 * MVP rule: an order is loaded at the warehouse holding its reservation (`depotId`) and can be
 * served only by a vehicle based at that warehouse; every route starts and ends at that depot.
 */
export interface PlanningDepot {
  id: string;
  nodeId: string;
}

export interface PlanningVehicle {
  id: string;
  depotId: string;
  capacity: { weightG: number; volumeCm3: number };
  equipment: readonly string[];
  shiftStart: number;
  shiftEnd: number;
  costPerKmMinor: number;
  fixedCostMinor: number;
  /** False when in maintenance or otherwise not assignable. */
  available: boolean;
}

export interface PlanningOrder {
  id: string;
  depotId: string;
  nodeId: string;
  weightG: number;
  volumeCm3: number;
  priority: number;
  earliest: number;
  latest: number;
  hardWindow: boolean;
  serviceSec: number;
  requiredEquipment: readonly string[];
  /** Ids of orders that must be served earlier on the same route. */
  dependsOn: readonly string[];
  /** Stock is reserved at `depotId`. */
  reserved: boolean;
}

export interface ObjectiveNormalization {
  distanceM: number;
  costMinor: number;
  latenessSec: number;
}

export interface PlanningInput {
  graph: Graph;
  depots: readonly PlanningDepot[];
  vehicles: readonly PlanningVehicle[];
  orders: readonly PlanningOrder[];
  /** Edges with these restriction tags are not used. */
  avoid?: readonly string[];
  weights?: Partial<ObjectiveWeights>;
  /** Shared scale for the weighted score; computed from the input when omitted. */
  normalization?: ObjectiveNormalization;
}

export interface PlannedStop {
  orderId: string;
  nodeId: string;
  arrival: number;
  serviceStart: number;
  departure: number;
  lateSec: number;
}

export interface PlannedLeg {
  /** Graph node ids from the previous stop (or depot) to the next stop (or depot). */
  nodes: string[];
  distanceM: number;
  durationSec: number;
}

export interface PlannedRoute {
  vehicleId: string;
  depotId: string;
  depotNodeId: string;
  startTime: number;
  endTime: number;
  stops: PlannedStop[];
  /** legs.length === stops.length + 1 */
  legs: PlannedLeg[];
  distanceM: number;
  durationSec: number;
  loadWeightG: number;
  loadVolumeCm3: number;
  costMinor: number;
  latenessSec: number;
}

export interface PlanSolution {
  algorithm: string;
  algorithmVersion: string;
  routes: PlannedRoute[];
  unserved: UnservedOrder[];
  normalization: ObjectiveNormalization;
}

export const DEFAULT_WEIGHTS: ObjectiveWeights = { distance: 1, cost: 0.5, lateness: 0.25 };

export type { ReasonCode };
