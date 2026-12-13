import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdempotencyKey, Inventory, Order, Plan, Reservation, Trip, Vehicle } from '../db/models.js';
import { auth, createHarness, generatePlan, seedPlanningScenario, type Harness, type PlanningScenario } from '../test/harness.js';

/** Regression tests for plan/stock lifecycle edge cases found in review. */
let h: Harness;
let s: PlanningScenario;
beforeAll(async () => {
  h = await createHarness();
  s = await seedPlanningScenario(h, 6);
});
afterAll(async () => h?.close());
const a = () => auth(h.adminToken);

async function approvedPlan() {
  const plan = await generatePlan(h);
  const approved = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(a()).send({ version: plan.version }).expect(200);
  return { plan, approved: approved.body };
}

describe('plan lifecycle', () => {
  it('cancelling an approved plan restores orders, vehicles and trips', async () => {
    const { plan, approved } = await approvedPlan();
    await request(h.app).post(`/api/v1/plans/${plan.id}/cancel`).set(a()).send({ version: approved.version }).expect(200);
    const trips = await Trip.find({ planId: plan.id }).lean();
    expect(trips.every((t) => t.status === 'CANCELLED')).toBe(true);
    expect(await Vehicle.countDocuments({ _id: { $in: trips.map((t) => t.vehicleId) }, status: 'AVAILABLE' })).toBe(trips.length);
    const orderIds = trips.flatMap((t) => t.stops.map((x) => x.orderId));
    expect(await Order.countDocuments({ _id: { $in: orderIds }, status: 'RESERVED', planId: null })).toBe(orderIds.length);
  });

  it('the expiry job never releases stock held by a PLANNED order', async () => {
    const { plan, approved } = await approvedPlan();
    const trip = (await Trip.findOne({ planId: plan.id }).lean())!;
    const order = (await Order.findById(trip.stops[0]!.orderId).lean())!;
    await Reservation.updateOne({ _id: order.reservationId }, { expiresAt: new Date(Date.now() - 1000) });
    await h.services.inventory.releaseExpired(new Date());
    expect((await Reservation.findById(order.reservationId).lean())!.status).toBe('ACTIVE');
    expect((await Order.findById(order._id).lean())!.status).toBe('PLANNED');
    await request(h.app).post(`/api/v1/plans/${plan.id}/cancel`).set(a()).send({ version: approved.version }).expect(200);
  });

  it('dispatch rolls back when a reservation is no longer active', async () => {
    const { plan } = await approvedPlan();
    const trip = (await Trip.findOne({ planId: plan.id }).lean())!;
    const order = (await Order.findById(trip.stops[0]!.orderId).lean())!;
    await Reservation.updateOne({ _id: order.reservationId }, { status: 'EXPIRED' });
    const before = (await Inventory.findOne({ warehouseId: s.warehouseId }).lean())!;
    const res = await request(h.app).post(`/api/v1/plans/${plan.id}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-rollback-1').expect(422);
    expect(res.body.code).toBe('BUSINESS_RULE');
    const after = (await Inventory.findOne({ warehouseId: s.warehouseId }).lean())!;
    expect(after.onHand).toBe(before.onHand);
    expect((await Plan.findById(plan.id).lean())!.status).toBe('APPROVED');
    expect(await Order.countDocuments({ planId: plan.id, status: 'DISPATCHED' })).toBe(0);
    // The failed attempt released its idempotency key, so a retry runs again (and fails again).
    await request(h.app).post(`/api/v1/plans/${plan.id}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-rollback-1').expect(422);
    // Release the vehicles for the following tests.
    const current = (await Plan.findById(plan.id).lean())!;
    await request(h.app).post(`/api/v1/plans/${plan.id}/cancel`).set(a()).send({ version: current.version }).expect(200);
  });

  it('refuses to approve a plan that serves no orders', async () => {
    const vehicles = await Vehicle.find({ status: 'AVAILABLE' }).lean();
    for (const v of vehicles) {
      await request(h.app).patch(`/api/v1/vehicles/${v._id}`).set(a()).send({ version: v.version, status: 'MAINTENANCE' }).expect(200);
    }
    const plan = await generatePlan(h);
    expect(plan.candidate.routes).toEqual([]);
    const res = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(a()).send({ version: plan.version }).expect(422);
    expect(res.body.code).toBe('BUSINESS_RULE');
    for (const v of await Vehicle.find({ status: 'MAINTENANCE' }).lean()) {
      await request(h.app).patch(`/api/v1/vehicles/${v._id}`).set(a()).send({ version: v.version, status: 'AVAILABLE' }).expect(200);
    }
  });

  it('refuses manual status or capacity changes for a vehicle with a live trip', async () => {
    const { plan, approved } = await approvedPlan();
    const trip = (await Trip.findOne({ planId: plan.id, status: 'PLANNED' }).lean())!;
    const v = (await Vehicle.findById(trip.vehicleId).lean())!;
    const res = await request(h.app).patch(`/api/v1/vehicles/${v._id}`).set(a()).send({ version: v.version, status: 'AVAILABLE' }).expect(422);
    expect(res.body.code).toBe('BUSINESS_RULE');
    await request(h.app)
      .patch(`/api/v1/vehicles/${v._id}`)
      .set(a())
      .send({ version: v.version, capacity: { weightG: 1, volumeCm3: 1 } })
      .expect(422);
    await request(h.app).post(`/api/v1/plans/${plan.id}/cancel`).set(a()).send({ version: approved.version }).expect(200);
  });
});

describe('idempotency keys', () => {
  it('reclaims a key left IN_PROGRESS by a crashed request after the lock timeout', async () => {
    const tokenPayload = JSON.parse(Buffer.from(h.adminToken.split('.')[1]!, 'base64url').toString());
    const scope = `${h.tenantId}:${tokenPayload.sub}:POST:/api/v1/inventory/adjustments:crashed-key-01`;
    const body = { warehouseId: s.warehouseId, sku: 'PARCEL', delta: 1, reason: 'RECEIPT' };
    const { createHash } = await import('node:crypto');
    await IdempotencyKey.create({
      scope,
      requestHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
      state: 'IN_PROGRESS',
      lockedAt: new Date(Date.now() - 120_000),
      expiresAt: new Date(Date.now() + 3600_000),
    });
    await request(h.app).post('/api/v1/inventory/adjustments').set(a()).set('Idempotency-Key', 'crashed-key-01').send(body).expect(201);
  });
});

describe('trip events', () => {
  it('accepts a stop completion delivered after a newer position report', async () => {
    const { plan } = await approvedPlan();
    await request(h.app).post(`/api/v1/plans/${plan.id}/dispatch`).set(a()).set('Idempotency-Key', 'dispatch-late-1').expect(200);
    const trip = (await Trip.findOne({ planId: plan.id }).lean())!;
    const stopId = String(trip.stops[0]!._id);
    const post = (body: Record<string, unknown>) =>
      request(h.app).post(`/api/v1/trips/${trip._id}/events`).set(a()).send({ observedAt: new Date().toISOString(), ...body });
    await post({ sequence: 1, type: 'ACKNOWLEDGE' }).expect(200);
    await post({ sequence: 2, type: 'START' }).expect(200);
    await post({ sequence: 3, type: 'ARRIVE', stopId }).expect(200);
    await post({ sequence: 5, type: 'POSITION', location: { lat: 12.9, lng: 77.5 } }).expect(200);
    const late = await post({ sequence: 4, type: 'COMPLETE', stopId }).expect(200);
    expect(late.body.ignored).toBe(false);
    expect(late.body.trip.stops[0].status).toBe('COMPLETED');
    // A stale position is still dropped, and an exact duplicate sequence is ignored.
    expect((await post({ sequence: 4, type: 'POSITION', location: { lat: 1, lng: 1 } }).expect(200)).body.ignored).toBe(true);
    expect((await post({ sequence: 4, type: 'COMPLETE', stopId }).expect(200)).body.ignored).toBe(true);
  });
});
