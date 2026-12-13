/**
 * Server-validated state machines (PRD §02). Each machine is a transition table:
 * `table[from]` lists the states reachable in one step. Terminal states map to `[]`.
 * The API calls `assertTransition` before every status write and records an audit event.
 */

export const OrderStatus = {
  DRAFT: 'DRAFT',
  PENDING: 'PENDING',
  RESERVED: 'RESERVED',
  PLANNED: 'PLANNED',
  DISPATCHED: 'DISPATCHED',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const PlanStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  CANDIDATE: 'CANDIDATE',
  APPROVED: 'APPROVED',
  DISPATCHED: 'DISPATCHED',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  STALE: 'STALE',
  CANCELLED: 'CANCELLED',
} as const;
export type PlanStatus = (typeof PlanStatus)[keyof typeof PlanStatus];

export const VehicleStatus = {
  AVAILABLE: 'AVAILABLE',
  ASSIGNED: 'ASSIGNED',
  IN_TRANSIT: 'IN_TRANSIT',
  MAINTENANCE: 'MAINTENANCE',
} as const;
export type VehicleStatus = (typeof VehicleStatus)[keyof typeof VehicleStatus];

export const TripStatus = {
  PLANNED: 'PLANNED',
  DISPATCHED: 'DISPATCHED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
export type TripStatus = (typeof TripStatus)[keyof typeof TripStatus];

export const StopStatus = {
  PENDING: 'PENDING',
  ARRIVED: 'ARRIVED',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type StopStatus = (typeof StopStatus)[keyof typeof StopStatus];

export const ReservationStatus = {
  ACTIVE: 'ACTIVE',
  RELEASED: 'RELEASED',
  CONSUMED: 'CONSUMED',
  EXPIRED: 'EXPIRED',
} as const;
export type ReservationStatus = (typeof ReservationStatus)[keyof typeof ReservationStatus];

export const JobStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  TIMEOUT: 'TIMEOUT',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

export type TransitionTable<S extends string> = Readonly<Record<S, readonly S[]>>;

export const orderTransitions: TransitionTable<OrderStatus> = {
  DRAFT: ['PENDING', 'CANCELLED'],
  PENDING: ['RESERVED', 'CANCELLED'],
  // RESERVED → PENDING when a reservation expires or is released without cancelling the order.
  RESERVED: ['PLANNED', 'PENDING', 'CANCELLED'],
  // PLANNED → RESERVED when the owning plan is cancelled before dispatch.
  PLANNED: ['DISPATCHED', 'RESERVED', 'CANCELLED'],
  DISPATCHED: ['DELIVERED', 'FAILED'],
  DELIVERED: [],
  // A failed delivery may start a new attempt; the attempt counter is incremented.
  FAILED: ['PENDING'],
  CANCELLED: [],
};

export const planTransitions: TransitionTable<PlanStatus> = {
  QUEUED: ['RUNNING', 'FAILED', 'CANCELLED'],
  RUNNING: ['CANDIDATE', 'FAILED', 'CANCELLED'],
  CANDIDATE: ['APPROVED', 'STALE', 'CANCELLED'],
  APPROVED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['COMPLETED'],
  COMPLETED: [],
  FAILED: [],
  STALE: [],
  CANCELLED: [],
};

export const vehicleTransitions: TransitionTable<VehicleStatus> = {
  AVAILABLE: ['ASSIGNED', 'MAINTENANCE'],
  ASSIGNED: ['IN_TRANSIT', 'AVAILABLE'],
  IN_TRANSIT: ['AVAILABLE', 'MAINTENANCE'],
  MAINTENANCE: ['AVAILABLE'],
};

export const tripTransitions: TransitionTable<TripStatus> = {
  PLANNED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['ACKNOWLEDGED', 'CANCELLED'],
  ACKNOWLEDGED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const stopTransitions: TransitionTable<StopStatus> = {
  PENDING: ['ARRIVED', 'FAILED'],
  ARRIVED: ['COMPLETED', 'FAILED'],
  COMPLETED: [],
  FAILED: [],
};

export const reservationTransitions: TransitionTable<ReservationStatus> = {
  ACTIVE: ['RELEASED', 'CONSUMED', 'EXPIRED'],
  RELEASED: [],
  CONSUMED: [],
  EXPIRED: [],
};

export const machines = {
  order: orderTransitions,
  plan: planTransitions,
  vehicle: vehicleTransitions,
  trip: tripTransitions,
  stop: stopTransitions,
  reservation: reservationTransitions,
} as const;
export type MachineName = keyof typeof machines;

export function canTransition<S extends string>(
  table: TransitionTable<S>,
  from: S,
  to: S,
): boolean {
  return table[from]?.includes(to) ?? false;
}

export function isTerminal<S extends string>(table: TransitionTable<S>, state: S): boolean {
  return (table[state]?.length ?? 0) === 0;
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`Invalid ${machine} transition ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition<S extends string>(
  machine: string,
  table: TransitionTable<S>,
  from: S,
  to: S,
): void {
  if (!canTransition(table, from, to)) throw new InvalidTransitionError(machine, from, to);
}
