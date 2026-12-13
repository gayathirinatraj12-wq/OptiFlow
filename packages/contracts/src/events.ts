/**
 * Socket.IO events (PRD §10). Every event carries eventId, entityId, version and timestamp.
 * Clients treat events as hints and refetch authoritative state on reconnect.
 */
export const SocketEvent = {
  PLAN_PROGRESS: 'plan.progress',
  PLAN_READY: 'plan.ready',
  PLAN_FAILED: 'plan.failed',
  TRIP_UPDATED: 'trip.updated',
  INVENTORY_CHANGED: 'inventory.changed',
} as const;
export type SocketEvent = (typeof SocketEvent)[keyof typeof SocketEvent];

export interface EventEnvelope<T = unknown> {
  eventId: string;
  type: SocketEvent;
  tenantId: string;
  entityId: string;
  version: number;
  timestamp: string;
  data: T;
}

export interface PlanProgressData {
  stage: string;
  percent: number;
}
export interface PlanReadyData {
  status: string;
}
export interface PlanFailedData {
  error: string;
}
export interface TripUpdatedData {
  status: string;
  driverId: string | null;
  position?: { lat: number; lng: number };
  stopId?: string;
  stopStatus?: string;
}
export interface InventoryChangedData {
  warehouseId: string;
  sku: string;
}

/**
 * Room naming, shared by the API (join) and the publisher (emit). Staff roles join their
 * tenant's staff room; drivers only join their personal room, so they receive events for
 * their own trips and nothing else (AC-19).
 */
export const rooms = {
  staff: (tenantId: string) => `staff:${tenantId}`,
  user: (userId: string) => `user:${userId}`,
} as const;

/** Redis pub/sub channel carrying outbox events from the worker to API socket servers. */
export const EVENTS_CHANNEL = 'optiflow:events';
