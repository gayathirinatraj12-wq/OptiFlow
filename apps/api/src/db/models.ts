import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import {
  ALL_ROLES,
  JobStatus,
  OrderStatus,
  PlanStatus,
  ReservationStatus,
  StopStatus,
  TripStatus,
  VehicleStatus,
} from '@optiflow/contracts';

/**
 * MongoDB data model (PRD §09). Every business record is tenant-scoped. Integer base units,
 * UTC dates. Optimistic concurrency uses an explicit `version` field: writes filter on the
 * expected version and increment it.
 */
const opts = { versionKey: false as const, timestamps: true };
const { ObjectId } = Schema.Types;
const enumOf = (o: Record<string, string>) => Object.values(o);

const latLng = new Schema({ lat: Number, lng: Number }, { _id: false });
const geoPoint = new Schema(
  { type: { type: String, enum: ['Point'], default: 'Point' }, coordinates: [Number] },
  { _id: false },
);
const capacity = new Schema({ weightG: Number, volumeCm3: Number }, { _id: false });
const dayRange = new Schema({ startSec: Number, endSec: Number }, { _id: false });
const item = new Schema({ sku: String, quantity: Number }, { _id: false });

const tenantSchema = new Schema(
  { slug: { type: String, required: true, unique: true }, name: { type: String, required: true } },
  opts,
);

const userSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    email: { type: String, required: true },
    name: { type: String, required: true },
    role: { type: String, enum: ALL_ROLES, required: true },
    passwordHash: { type: String, required: true },
    active: { type: Boolean, default: true },
    version: { type: Number, default: 0 },
  },
  opts,
);
userSchema.index({ tenantId: 1, email: 1 }, { unique: true });

const refreshTokenSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    userId: { type: ObjectId, required: true },
    tokenHash: { type: String, required: true, unique: true },
    familyId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  opts,
);
// Expired tokens are useless; TTL clean-up is safe here (no business state depends on them).
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const warehouseSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true, index: true },
    name: { type: String, required: true },
    nodeId: { type: String, required: true },
    location: { type: geoPoint, required: true },
    hours: { type: dayRange, required: true },
    serviceMaxTravelSec: { type: Number, required: true },
    planningFence: { type: Number, default: 0 },
    handlingCostMinor: { type: Number, default: 0 },
    version: { type: Number, default: 0 },
  },
  opts,
);
warehouseSchema.index({ location: '2dsphere' });

const productSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    weightG: { type: Number, required: true },
    volumeCm3: { type: Number, required: true },
    version: { type: Number, default: 0 },
  },
  opts,
);
productSchema.index({ tenantId: 1, sku: 1 }, { unique: true });

const inventorySchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    warehouseId: { type: ObjectId, required: true },
    sku: { type: String, required: true },
    onHand: { type: Number, required: true, default: 0, min: 0 },
    reserved: { type: Number, required: true, default: 0, min: 0 },
    version: { type: Number, default: 0 },
  },
  opts,
);
inventorySchema.index({ tenantId: 1, warehouseId: 1, sku: 1 }, { unique: true });
inventorySchema.index({ tenantId: 1, sku: 1 });

/** Immutable ledger; the source for rebuilding derived analytics (FR-04). */
const stockLedgerSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    inventoryId: { type: ObjectId, required: true },
    warehouseId: { type: ObjectId, required: true },
    sku: { type: String, required: true },
    onHandDelta: { type: Number, default: 0 },
    reservedDelta: { type: Number, default: 0 },
    reason: { type: String, required: true },
    orderId: { type: ObjectId, default: null },
    actorId: { type: ObjectId, default: null },
    note: { type: String },
  },
  { versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
);
stockLedgerSchema.index({ inventoryId: 1, createdAt: 1 });

const reservationSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    orderId: { type: ObjectId, required: true },
    warehouseId: { type: ObjectId, required: true },
    items: { type: [item], required: true },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: enumOf(ReservationStatus), required: true },
    version: { type: Number, default: 0 },
  },
  opts,
);
reservationSchema.index({ status: 1, expiresAt: 1 });
reservationSchema.index({ tenantId: 1, orderId: 1 });

const orderSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    externalRef: { type: String, required: true },
    status: { type: String, enum: enumOf(OrderStatus), required: true },
    items: { type: [item], required: true },
    weightG: { type: Number, required: true },
    volumeCm3: { type: Number, required: true },
    destination: {
      nodeId: { type: String, required: true },
      location: { type: latLng },
      address: { type: String },
    },
    window: {
      earliest: { type: Date, required: true },
      latest: { type: Date, required: true },
      hard: { type: Boolean, default: true },
    },
    priority: { type: Number, required: true },
    serviceDurationSec: { type: Number, required: true },
    requiredEquipment: { type: [String], default: [] },
    dependsOnRefs: { type: [String], default: [] },
    warehouseId: { type: ObjectId, default: null },
    reservationId: { type: ObjectId, default: null },
    planId: { type: ObjectId, default: null },
    attempt: { type: Number, default: 1 },
    deliveredAt: { type: Date, default: null },
    version: { type: Number, default: 0 },
  },
  opts,
);
orderSchema.index({ tenantId: 1, externalRef: 1 }, { unique: true });
orderSchema.index({ tenantId: 1, status: 1, _id: -1 });

const vehicleSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true, index: true },
    name: { type: String, required: true },
    depotWarehouseId: { type: ObjectId, required: true },
    driverId: { type: ObjectId, default: null },
    capacity: { type: capacity, required: true },
    equipment: { type: [String], default: [] },
    shift: { type: dayRange, required: true },
    costPerKmMinor: { type: Number, default: 0 },
    fixedCostMinor: { type: Number, default: 0 },
    status: { type: String, enum: enumOf(VehicleStatus), required: true },
    version: { type: Number, default: 0 },
  },
  opts,
);

/** Graph versions; node/edge payloads live in bounded chunk documents. */
const graphSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    nodeCount: { type: Number, required: true },
    edgeCount: { type: Number, required: true },
    active: { type: Boolean, default: false },
    parentGraphId: { type: ObjectId, default: null },
    createdBy: { type: ObjectId, default: null },
  },
  opts,
);
graphSchema.index({ tenantId: 1, version: 1 }, { unique: true });
graphSchema.index({ tenantId: 1, active: 1 });

const graphChunkSchema = new Schema(
  {
    graphId: { type: ObjectId, required: true },
    kind: { type: String, enum: ['nodes', 'edges'], required: true },
    seq: { type: Number, required: true },
    data: { type: Schema.Types.Mixed, required: true },
  },
  { versionKey: false },
);
graphChunkSchema.index({ graphId: 1, kind: 1, seq: 1 }, { unique: true });

const planSchema = new Schema(
  {
    jobToken: { type: String, default: null },
    jobLeaseUntil: { type: Date, default: null },
    jobAttempts: { type: Number, default: 0 },
    tenantId: { type: ObjectId, required: true },
    status: { type: String, enum: enumOf(PlanStatus), required: true },
    request: { type: Schema.Types.Mixed, required: true },
    /** Ids + versions of every input record (graph, orders, reservations, vehicles). */
    snapshotRefs: { type: Schema.Types.Mixed, default: null },
    /** The exact planning input, so a candidate can be reproduced and audited. */
    snapshot: { type: Schema.Types.Mixed, default: null },
    algorithm: { type: String, default: null },
    algorithmVersion: { type: String, default: null },
    progress: { stage: String, percent: Number },
    objective: { type: Schema.Types.Mixed, default: null },
    baseline: { type: Schema.Types.Mixed, default: null },
    candidate: { type: Schema.Types.Mixed, default: null },
    violations: { type: Schema.Types.Mixed, default: [] },
    unserved: { type: Schema.Types.Mixed, default: [] },
    warnings: { type: [String], default: [] },
    metrics: { type: Schema.Types.Mixed, default: null },
    validation: { type: Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
    createdBy: { type: ObjectId, required: true },
    approvedBy: { type: ObjectId, default: null },
    approvedAt: { type: Date, default: null },
    dispatchedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    version: { type: Number, default: 0 },
  },
  opts,
);
planSchema.index({ tenantId: 1, status: 1, createdAt: -1 });

const stopSchema = new Schema({
  orderId: { type: ObjectId, required: true },
  nodeId: { type: String, required: true },
  sequence: { type: Number, required: true },
  plannedArrival: { type: Date, required: true },
  plannedServiceStart: { type: Date, required: true },
  plannedDeparture: { type: Date, required: true },
  eta: { type: Date, default: null },
  status: { type: String, enum: enumOf(StopStatus), default: 'PENDING' },
  actualArrival: { type: Date, default: null },
  actualDeparture: { type: Date, default: null },
  failureReason: { type: String, default: null },
});

const tripSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    planId: { type: ObjectId, required: true, index: true },
    vehicleId: { type: ObjectId, required: true },
    driverId: { type: ObjectId, default: null },
    depotWarehouseId: { type: ObjectId, required: true },
    stops: { type: [stopSchema], default: [] },
    legs: { type: Schema.Types.Mixed, default: [] },
    plannedDistanceM: { type: Number, required: true },
    actualDistanceM: { type: Number, default: 0 },
    loadWeightG: { type: Number, required: true },
    loadVolumeCm3: { type: Number, required: true },
    capacityWeightG: { type: Number, required: true },
    capacityVolumeCm3: { type: Number, required: true },
    plannedStart: { type: Date, required: true },
    plannedEnd: { type: Date, required: true },
    status: { type: String, enum: enumOf(TripStatus), required: true },
    lastSequence: { type: Number, default: -1 },
    position: { type: latLng, default: null },
    version: { type: Number, default: 0 },
  },
  opts,
);
tripSchema.index({ vehicleId: 1, status: 1 });
tripSchema.index({ tenantId: 1, driverId: 1, status: 1 });

const trackingEventSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    tripId: { type: ObjectId, required: true },
    sequence: { type: Number, required: true },
    type: { type: String, required: true },
    stopId: { type: ObjectId, default: null },
    location: { type: latLng, default: null },
    observedAt: { type: Date, required: true },
    actorId: { type: ObjectId, default: null },
    reason: { type: String },
  },
  { versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
);
trackingEventSchema.index({ tripId: 1, sequence: 1 }, { unique: true });

const benchmarkRunSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    datasetHash: { type: String, required: true },
    seed: { type: Number, required: true },
    family: { type: String, required: true },
    algorithms: { type: [String], required: true },
    config: { type: Schema.Types.Mixed, required: true },
    status: { type: String, enum: enumOf(JobStatus), required: true },
    report: { type: Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
    createdBy: { type: ObjectId, required: true },
  },
  opts,
);
benchmarkRunSchema.index({ tenantId: 1, createdAt: -1 });

const auditSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    actorId: { type: ObjectId, default: null },
    eventType: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: ObjectId, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    requestId: { type: String, default: null },
  },
  { versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ tenantId: 1, createdAt: -1 });
auditSchema.index({ tenantId: 1, entityId: 1, createdAt: 1 });

/** Transactional outbox: written in the same transaction as the state change it announces. */
const outboxSchema = new Schema(
  {
    tenantId: { type: ObjectId, required: true },
    eventType: { type: String, required: true },
    entityId: { type: ObjectId, required: true },
    entityVersion: { type: Number, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    deliveryStatus: { type: String, enum: ['PENDING', 'DELIVERED', 'DEAD'], default: 'PENDING' },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    deliveredAt: { type: Date, default: null },
  },
  { versionKey: false, timestamps: true },
);
outboxSchema.index({ deliveryStatus: 1, createdAt: 1 });

const idempotencyKeySchema = new Schema(
  {
    scope: { type: String, required: true, unique: true },
    requestHash: { type: String, required: true },
    state: { type: String, enum: ['IN_PROGRESS', 'DONE'], required: true },
    lockedAt: { type: Date, default: null },
    responseStatus: { type: Number, default: null },
    responseBody: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false, timestamps: true },
);
idempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

function model<S extends Schema>(name: string, schema: S, collection: string) {
  return (
    (mongoose.models[name] as Model<InferSchemaType<S>> | undefined) ??
    mongoose.model<InferSchemaType<S>>(name, schema as never, collection)
  );
}

export const Tenant = model('Tenant', tenantSchema, 'tenants');
export const User = model('User', userSchema, 'users');
export const RefreshToken = model('RefreshToken', refreshTokenSchema, 'refreshTokens');
export const Warehouse = model('Warehouse', warehouseSchema, 'warehouses');
export const Product = model('Product', productSchema, 'products');
export const Inventory = model('Inventory', inventorySchema, 'inventory');
export const StockLedger = model('StockLedger', stockLedgerSchema, 'stockLedger');
export const Reservation = model('Reservation', reservationSchema, 'reservations');
export const Order = model('Order', orderSchema, 'orders');
export const Vehicle = model('Vehicle', vehicleSchema, 'vehicles');
export const GraphVersion = model('GraphVersion', graphSchema, 'graphs');
export const GraphChunk = model('GraphChunk', graphChunkSchema, 'graphChunks');
export const Plan = model('Plan', planSchema, 'plans');
export const Trip = model('Trip', tripSchema, 'trips');
export const TrackingEvent = model('TrackingEvent', trackingEventSchema, 'trackingEvents');
export const BenchmarkRun = model('BenchmarkRun', benchmarkRunSchema, 'benchmarkRuns');
export const AuditEvent = model('AuditEvent', auditSchema, 'audit');
export const OutboxEvent = model('OutboxEvent', outboxSchema, 'outbox');
export const IdempotencyKey = model('IdempotencyKey', idempotencyKeySchema, 'idempotencyKeys');

export const allModels = [
  Tenant,
  User,
  RefreshToken,
  Warehouse,
  Product,
  Inventory,
  StockLedger,
  Reservation,
  Order,
  Vehicle,
  GraphVersion,
  GraphChunk,
  Plan,
  Trip,
  TrackingEvent,
  BenchmarkRun,
  AuditEvent,
  OutboxEvent,
  IdempotencyKey,
] as const;
