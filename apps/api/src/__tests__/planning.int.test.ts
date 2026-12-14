import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Inventory, Order, Plan, StockLedger, Trip, Vehicle } from '../db/models.js';
import { attachRealtime, relayOutbox } from '../realtime.js';
import { createLogger } from '../logger.js';
import {
  auth,
  createHarness,
  generatePlan,
  seedPlanningScenario,
  type Harness,
  type PlanningScenario,
} from '../test/harness.js';

let h: Harness;
let s: PlanningScenario;
beforeAll(async () => {
  h = await createHarness();
  s = await seedPlanningScenario(h, 8);
});
afterAll(async () => h?.close());
const a = () => auth(h.adminToken);

describe('plan generation (FR-17/FR-18 explainability, PRD §09 pipeline)', () => {
  it('queues a job and stores a validated candidate with baseline comparison', async () => {
    const plan = await generatePlan(h);
    expect(plan.status).toBe('CANDIDATE');
    expect(plan.validation).toMatchObject({ passed: true, violations: 0 });
    expect(plan.algorithm).toBe('insertion+hungarian+2opt+relocate');
    expect(plan.algorithmVersion).toMatch(/\d+\.\d+\.\d+/);
    expect(plan.snapshotRefs.graphVersion).toBe(1);
    expect(plan.objective.distanceM).toBeGreaterThan(0);
    expect(plan.baseline.objective).toBeTruthy();
    expect(plan.baseline.algorithm).toBe('nearest-neighbor+first-fit');
    const served = plan.candidate.routes.flatMap((r: { stops: { orderId: string }[] }) => r.stops.map((x) => x.orderId));
    expect(served.length + plan.unserved.length).toBe(8);
    expect(plan.metrics.elapsedMs).toBeGreaterThan(0);
    // Plans are explicitly not exported with personal addresses.
    const csv = await request(h.app).get(`/api/v1/plans/${plan.id}/export?format=csv`).set(a()).expect(200);
    expect(csv.text).toMatch(/^vehicleId,sequence,orderId/);
    expect(csv.text).not.toMatch(/Private Street/);
    await request(h.app).post(`/api/v1/plans/${plan.id}/cancel`).set(a()).send({ version: plan.version }).expect(200);
  });

  it('AC-14: a changed order makes the candidate stale on approval', async () => {
    const plan = await generatePlan(h);
    const orderId = plan.candidate.routes[0].stops[0].orderId;
    const order = (await request(h.app).get(`/api/v1/orders/${orderId}`).set(a())).body;
    await request(h.app).patch(`/api/v1/orders/${orderId}`).set(a()).send({ version: order.version, priority: 10 }).expect(200);
    const res = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(a()).send({ version: plan.version }).expect(409);
    expect(res.body.code).toBe('STALE_VERSION');
    expect(res.body.details.reasons).toContainEqual(expect.objectContaining({ entity: 'order', id: orderId }));
    expect((await Plan.findById(plan.id).lean())!.status).toBe('STALE');
  });

  it('AC-14: a changed vehicle or graph also makes the candidate stale', async () => {
    const plan = await generatePlan(h);
    const vehicleId = plan.candidate.routes[0].vehicleId;
    const v = await Vehicle.findById(vehicleId).lean();
    await request(h.app).patch(`/api/v1/vehicles/${vehicleId}`).set(a()).send({ version: v!.version, costPerKmMinor: 31 }).expect(200);
    const res = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(a()).send({ version: plan.version }).expect(409);
    expect(res.body.details.reasons).toContainEqual(expect.objectContaining({ entity: 'vehicle' }));
  });
});

describe('approval, dispatch and tracking (FR-12, FR-13)', () => {
  let planId: string;

  it('approves a fresh candidate: trips created, orders PLANNED, vehicles ASSIGNED', async () => {
    const plan = await generatePlan(h);
    planId = plan.id;
    const approved = await request(h.app).post(`/api/v1/plans/${planId}/approve`).set(a()).send({ version: plan.version }).expect(200);
    expect(approved.body.status).toBe('APPROVED');
    const trips = await Trip.find({ planId }).lean();
    expect(trips.length).toBe(plan.candidate.routes.length);
    for (const t of trips) expect(t.loadWeightG).toBeLessThanOrEqual(t.capacityWeightG);
    const served = plan.candidate.routes.flatMap((r: { stops: { orderId: string }[] }) => r.stops.map((x) => x.orderId));
    expect(await Order.countDocuments({ _id: { $in: served }, status: 'PLANNED' })).toBe(served.length);
    expect(await Vehicle.countDocuments({ _id: { $in: trips.map((t) => t.vehicleId) }, status: 'ASSIGNED' })).toBe(trips.length);
    // Approving again is an invalid transition.
    await request(h.app).post(`/api/v1/plans/${planId}/approve`).set(a()).send({ version: approved.body.version }).expect(422);
  });

  it('AC-17: repeated dispatch does not double-decrement stock', async () => {
    await request(h.app).post(`/api/v1/plans/${planId}/dispatch`).set(a()).expect(400); // key required
    const before = (await Inventory.findOne({ warehouseId: s.warehouseId, sku: 'PARCEL' }).lean())!;
    const first = await request(h.app).post(`/api/v1/plans/${planId}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-0001').expect(200);
    expect(first.body.status).toBe('DISPATCHED');
    const replay = await request(h.app).post(`/api/v1/plans/${planId}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-0001').expect(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    await request(h.app).post(`/api/v1/plans/${planId}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-0002').expect(200);
    const after = (await Inventory.findOne({ warehouseId: s.warehouseId, sku: 'PARCEL' }).lean())!;
    const trips = await Trip.find({ planId }).lean();
    const orderIds = trips.flatMap((t) => t.stops.map((x) => x.orderId));
    const orders = await Order.find({ _id: { $in: orderIds } }).lean();
    const units = orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity!, 0), 0);
    expect(before.onHand - after.onHand).toBe(units);
    expect(before.reserved - after.reserved).toBe(units);
    expect(await StockLedger.countDocuments({ reason: 'CONSUME', orderId: { $in: orderIds } })).toBe(orders.length);
  });

  it('AC-19: a driver cannot read or update another driver’s trip', async () => {
    const trips = await Trip.find({ planId }).lean();
    const trip = trips[0]!;
    const owner = s.vehicles.find((v) => v.driverId === String(trip.driverId))!;
    const other = s.vehicles.find((v) => v !== owner)!;
    await request(h.app).get(`/api/v1/trips/${trip._id}`).set(auth(other.driverToken)).expect(404);
    await request(h.app)
      .post(`/api/v1/trips/${trip._id}/events`)
      .set(auth(other.driverToken))
      .send({ sequence: 0, type: 'ACKNOWLEDGE', observedAt: new Date().toISOString() })
      .expect(404);
    const mine = await request(h.app).get('/api/v1/trips').set(auth(owner.driverToken)).expect(200);
    expect(mine.body.items.every((t: { driverId: string }) => t.driverId === owner.driverId)).toBe(true);
    await request(h.app).get(`/api/v1/trips/${trip._id}`).set(auth(owner.driverToken)).expect(200);
  });

  it('driver events advance the trip; stale sequences are ignored', async () => {
    const trip = (await Trip.find({ planId }).lean())[0]!;
    const owner = s.vehicles.find((v) => v.driverId === String(trip.driverId))!;
    const post = (body: Record<string, unknown>) =>
      request(h.app).post(`/api/v1/trips/${trip._id}/events`).set(auth(owner.driverToken)).send({ observedAt: new Date().toISOString(), ...body });
    expect((await post({ sequence: 1, type: 'ACKNOWLEDGE' }).expect(200)).body.trip.status).toBe('ACKNOWLEDGED');
    expect((await post({ sequence: 1, type: 'START' }).expect(200)).body.ignored).toBe(true);
    expect((await post({ sequence: 2, type: 'START' }).expect(200)).body.trip.status).toBe('IN_PROGRESS');
    const stopId = String(trip.stops[0]!._id);
    await post({ sequence: 3, type: 'COMPLETE', stopId }).expect(422); // must ARRIVE first
    await post({ sequence: 4, type: 'ARRIVE', stopId }).expect(200);
    const done = await post({ sequence: 5, type: 'COMPLETE', stopId }).expect(200);
    expect(done.body.trip.stops[0].status).toBe('COMPLETED');
    expect((await Order.findById(trip.stops[0]!.orderId).lean())!.status).toBe('DELIVERED');
  });

  it('simulation completes every trip and the plan', async () => {
    const trips = await Trip.find({ planId }).lean();
    for (const t of trips) {
      await request(h.app).post(`/api/v1/trips/${t._id}/simulate`).set(a()).expect(202);
    }
    await h.queue.drain();
    const after = await Trip.find({ planId }).lean();
    expect(after.every((t) => t.status === 'COMPLETED')).toBe(true);
    expect((await Plan.findById(planId).lean())!.status).toBe('COMPLETED');
    expect(await Vehicle.countDocuments({ _id: { $in: after.map((t) => t.vehicleId) }, status: 'AVAILABLE' })).toBe(after.length);
  });

  it('AC-21: dashboard totals reconcile with order and trip records', async () => {
    const summary = (await request(h.app).get('/api/v1/analytics/summary').set(a()).expect(200)).body;
    for (const status of ['PENDING', 'RESERVED', 'PLANNED', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'FAILED']) {
      expect(summary.orders.byStatus[status]).toBe(await Order.countDocuments({ status }));
    }
    expect(summary.orders.total).toBe(await Order.countDocuments({}));
    const trips = await Trip.find({ status: { $ne: 'CANCELLED' } }).lean();
    const usedW = trips.reduce((n, t) => n + t.loadWeightG, 0);
    const capW = trips.reduce((n, t) => n + t.capacityWeightG, 0);
    expect(summary.utilization.weight).toBeCloseTo(usedW / capW, 10);
    expect(summary.onTimeDenominator).toBe(summary.orders.delivered);
    expect(summary.onTimeRate).not.toBeNull();
    expect(summary.distance.completedTrips).toBe(trips.filter((t) => t.status === 'COMPLETED').length);
    const inv = await Inventory.findOne({ warehouseId: s.warehouseId }).lean();
    expect(summary.stock[0]).toMatchObject({ onHand: inv!.onHand, reserved: inv!.reserved });
    expect(summary.exceptions.stalePlans).toBe(await Plan.countDocuments({ status: 'STALE' }));
  });
});

describe('benchmarks (FR-17)', () => {
  it('AC-22: stores seed, environment and algorithm version with measured results', async () => {
    const created = await request(h.app)
      .post('/api/v1/benchmarks')
      .set(a())
      .send({ family: 'assignment', algorithms: ['hungarian', 'greedy'], size: 30, seed: 5, trials: 3 })
      .expect(202);
    await h.queue.drain();
    const run = (await request(h.app).get(`/api/v1/benchmarks/${created.body.id}`).set(a()).expect(200)).body;
    expect(run.status).toBe('COMPLETED');
    expect(run.report.config.seed).toBe(5);
    expect(run.report.environment.runtime).toMatch(/^node /);
    expect(run.report.algorithmVersion).toMatch(/\d+\.\d+\.\d+/);
    expect(run.report.results).toHaveLength(2);
    expect(run.datasetHash).toHaveLength(16);
  });

  it('AC-23: a timeout is recorded as TIMEOUT without invented metrics', async () => {
    const created = await request(h.app)
      .post('/api/v1/benchmarks')
      .set(a())
      .send({ family: 'string-search', algorithms: ['naive'], size: 20_000, seed: 1, trials: 50, warmup: 0, timeoutMs: 100 })
      .expect(202);
    await h.queue.drain();
    const run = (await request(h.app).get(`/api/v1/benchmarks/${created.body.id}`).set(a()).expect(200)).body;
    expect(run.status).toBe('TIMEOUT');
    const r = run.report.results[0];
    expect(r.status).toBe('TIMEOUT');
    expect(r.trialsCompleted).toBeLessThan(50);
  });
});

describe('realtime events (PRD §10)', () => {
  let server: ReturnType<typeof createServer>;
  let url: string;
  let rt: ReturnType<typeof attachRealtime>;
  beforeAll(async () => {
    server = createServer();
    rt = attachRealtime(server, { secret: h.config.JWT_ACCESS_SECRET, corsOrigins: [], logger: createLogger('silent') });
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await relayOutbox(() => undefined); // flush earlier events
  });
  afterAll(async () => {
    await rt.io.close(); // also closes the HTTP server and any open sockets
  });

  it('delivers outbox events to staff, scopes drivers, and rejects anonymous sockets', async () => {
    const staff = connect(url, { auth: { token: h.adminToken }, transports: ['websocket'] });
    const driver = connect(url, { auth: { token: s.vehicles[0]!.driverToken }, transports: ['websocket'] });
    const anon = connect(url, { transports: ['websocket'] });
    // Register before awaiting authenticated connections: DB authorization makes those
    // handshakes asynchronous, while anonymous rejection may arrive immediately.
    const anonRejected = new Promise<Error>((r) => anon.on('connect_error', r));
    await Promise.all([
      new Promise<void>((r) => staff.on('connect', () => r())),
      new Promise<void>((r) => driver.on('connect', () => r())),
    ]);
    const anonError = await anonRejected;
    expect(anonError.message).toBe('unauthenticated');
    const driverSaw: string[] = [];
    driver.onAny((event) => driverSaw.push(event));
    const changed = new Promise<{ entityId: string; eventId: string; version: number; data: { sku: string } }>((r) =>
      staff.on('inventory.changed', r),
    );
    const adjusted = await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(a())
      .send({ warehouseId: s.warehouseId, sku: 'PARCEL', delta: 5, reason: 'RECEIPT' })
      .expect(201);
    expect(await relayOutbox(rt.emit)).toBeGreaterThan(0);
    const event = await changed;
    expect(event.entityId).toBe(adjusted.body.id);
    expect(event.eventId).toBeTruthy();
    expect(event.version).toBe(adjusted.body.version);
    expect(event.data.sku).toBe('PARCEL');
    await new Promise((r) => setTimeout(r, 100));
    // Drivers only receive their own trip events, never tenant-wide stock or plan events.
    expect(driverSaw).toEqual([]);
    staff.close();
    driver.close();
    anon.close();
  });
});
