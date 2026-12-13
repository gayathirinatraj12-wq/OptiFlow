/**
 * Algorithm contract vocabulary (PRD §09). Shared by the engine, the worker and the UI so
 * statuses and reason codes are rendered identically everywhere.
 */
export const SolveStatus = {
  FEASIBLE: 'FEASIBLE',
  /** Only when optimality is proven by the algorithm. */
  OPTIMAL: 'OPTIMAL',
  /** Only when infeasibility is proven. */
  INFEASIBLE: 'INFEASIBLE',
  NO_SOLUTION_FOUND: 'NO_SOLUTION_FOUND',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  ERROR: 'ERROR',
} as const;
export type SolveStatus = (typeof SolveStatus)[keyof typeof SolveStatus];

/** Why an order was not served, or why a candidate violates a constraint. */
export const ReasonCode = {
  UNREACHABLE: 'UNREACHABLE',
  CAPACITY: 'CAPACITY',
  WINDOW: 'WINDOW',
  SHIFT: 'SHIFT',
  NO_ELIGIBLE_VEHICLE: 'NO_ELIGIBLE_VEHICLE',
  EQUIPMENT: 'EQUIPMENT',
  NO_STOCK: 'NO_STOCK',
  DEPENDENCY_CYCLE: 'DEPENDENCY_CYCLE',
  DEPENDENCY_UNSERVED: 'DEPENDENCY_UNSERVED',
  DEPENDENCY_ORDER: 'DEPENDENCY_ORDER',
  DUPLICATE_SERVICE: 'DUPLICATE_SERVICE',
  ILLEGAL_EDGE: 'ILLEGAL_EDGE',
  DEPOT: 'DEPOT',
  VEHICLE_UNAVAILABLE: 'VEHICLE_UNAVAILABLE',
  INSUFFICIENT_FLEET: 'INSUFFICIENT_FLEET',
  TIMEOUT: 'TIMEOUT',
} as const;
export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

export interface Violation {
  code: ReasonCode;
  message: string;
  orderId?: string;
  vehicleId?: string;
  details?: Record<string, unknown>;
}

export interface UnservedOrder {
  orderId: string;
  reason: ReasonCode;
  detail?: string;
}

/** Ordered objective: unserved priority weight first, then the weighted secondary score. */
export interface ObjectiveValue {
  unservedPriority: number;
  distanceM: number;
  operatingCostMinor: number;
  latenessSec: number;
  /** Normalized weighted sum of distance, cost and soft lateness. */
  weightedScore: number;
}
