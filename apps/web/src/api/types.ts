/** Response shapes as the API serialises them (ids as strings, dates as ISO strings). */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface Order {
  id: string;
  externalRef: string;
  status: string;
  items: { sku: string; quantity: number }[];
  weightG: number;
  volumeCm3: number;
  destination: { nodeId: string; location?: { lat: number; lng: number } };
  window: { earliest: string; latest: string; hard: boolean };
  priority: number;
  serviceDurationSec: number;
  warehouseId: string | null;
  planId: string | null;
  attempt: number;
  version: number;
  createdAt: string;
}

export interface Warehouse {
  id: string;
  name: string;
  nodeId: string;
  location: { coordinates: [number, number] };
  hours: { startSec: number; endSec: number };
  version: number;
}

export interface InventoryRecord {
  id: string;
  warehouseId: string;
  sku: string;
  onHand: number;
  reserved: number;
  available: number;
  version: number;
}

export interface Vehicle {
  id: string;
  name: string;
  depotWarehouseId: string;
  driverId: string | null;
  capacity: { weightG: number; volumeCm3: number };
  equipment: string[];
  shift: { startSec: number; endSec: number };
  costPerKmMinor: number;
  fixedCostMinor: number;
  status: string;
  version: number;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  version: number;
}

export interface Objective {
  unservedPriority: number;
  distanceM: number;
  operatingCostMinor: number;
  latenessSec: number;
  weightedScore: number;
}

export interface PlannedRoute {
  vehicleId: string;
  depotId: string;
  depotNodeId: string;
  startTime: number;
  endTime: number;
  stops: { orderId: string; nodeId: string; arrival: number; serviceStart: number; departure: number; lateSec: number }[];
  legs: { nodes: string[]; distanceM: number; durationSec: number }[];
  distanceM: number;
  durationSec: number;
  loadWeightG: number;
  loadVolumeCm3: number;
  costMinor: number;
}

export interface Unserved {
  orderId: string;
  reason: string;
  detail?: string;
}

export interface Plan {
  id: string;
  status: string;
  algorithm: string | null;
  algorithmVersion: string | null;
  progress?: { stage: string; percent: number };
  objective: Objective | null;
  candidate: { routes: PlannedRoute[]; unserved: Unserved[] } | null;
  baseline: {
    status: string;
    algorithm: string | null;
    objective: Objective | null;
    unserved: Unserved[];
    routes: number;
    metrics: Record<string, number>;
    solution: { routes: PlannedRoute[] } | null;
  } | null;
  violations: { code: string; message: string }[];
  unserved: Unserved[];
  warnings: string[];
  metrics: Record<string, number | string> | null;
  validation: { passed: boolean; violations: number; checkedAt: string } | null;
  snapshotRefs: { graphId: string; graphVersion: number } | null;
  error: string | null;
  version: number;
  createdAt: string;
}

export interface Trip {
  id: string;
  planId: string;
  vehicleId: string;
  driverId: string | null;
  status: string;
  stops: {
    _id: string;
    orderId: string;
    nodeId: string;
    sequence: number;
    plannedArrival: string;
    eta: string | null;
    status: string;
    actualArrival: string | null;
  }[];
  legs: { nodes: string[]; distanceM: number; durationSec: number }[];
  plannedDistanceM: number;
  actualDistanceM: number;
  lastSequence: number;
  position: { lat: number; lng: number } | null;
  version: number;
}

export interface GraphSummary {
  id: string;
  version: number;
  name: string;
  nodeCount: number;
  edgeCount: number;
  active: boolean;
  createdAt: string;
}

export interface GraphPayload {
  id: string;
  version: number;
  nodes: { id: string; lat: number; lng: number }[];
  edges: { from: string; to: string; distanceM: number; travelSec: number; disabled?: boolean }[];
}

export interface AnalyticsSummary {
  generatedAt: string;
  orders: {
    byStatus: Record<string, number>;
    total: number;
    open: number;
    delivered: number;
    failed: number;
    cancelled: number;
    unservedInLatestPlan: number | null;
  };
  onTimeRate: number | null;
  onTimeDenominator: number;
  distance: { plannedM: number | null; actualM: number | null; completedTrips: number };
  utilization: { weight: number | null; volume: number | null; trips: number };
  stock: { warehouseId: string; name: string; onHand: number; reserved: number; available: number }[];
  exceptions: { failedStops: number; failedOrders: number; stalePlans: number; failedPlans: number };
}

export interface BenchmarkRun {
  id: string;
  family: string;
  algorithms: string[];
  seed: number;
  datasetHash: string;
  status: string;
  config: { size: number; trials: number; warmup: number; timeoutMs: number };
  report: {
    algorithmVersion: string;
    environment: { runtime: string; platform: string; arch: string; cpu: string; cores: number };
    results: {
      algorithm: string;
      status: string;
      trialsCompleted: number;
      runtime: { medianMs: number; p95Ms: number; minMs: number; maxMs: number } | null;
      peakHeapDeltaBytes: number | null;
      objective: number | null;
      feasible: boolean | null;
      error?: string;
    }[];
  } | null;
  error: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}
