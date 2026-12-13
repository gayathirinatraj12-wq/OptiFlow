import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Inventory } from '../db/models.js';
import { auth, createHarness, day, generatePlan, type Harness } from '../test/harness.js';
import { createRng, gridCity } from '@optiflow/algorithms';

/**
 * PRD §12 end-to-end flow at API level: order → reserve → plan → approve → dispatch →
 * deliver, driven entirely over HTTP with the roles the PRD assigns to each step.
 */
let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h?.close());

describe('E2E: order → reserve → plan → approve → dispatch → deliver', () => {
  it('runs the primary journey and keeps stock, statuses and metrics consistent', async () => {
    const admin = auth(h.adminToken);
    const dispatcher = auth((await h.userToken('DISPATCHER')).token);
    const operator = auth((await h.userToken('WAREHOUSE_OPERATOR')).token);
    const driver = await h.userToken('DRIVER');

    // 1. Master data and road graph (admin).
    const graph = gridCity(createRng(3), 5, 5);
    await request(h.app).post('/api/v1/graphs/import').set(admin).send({ name: 'city', ...graph }).expect(201);
    const depot = graph.nodes[0]!;
    const wh = (
      await request(h.app)
        .post('/api/v1/warehouses')
        .set(admin)
        .send({ name: 'Depot', nodeId: depot.id, location: { lat: depot.lat, lng: depot.lng }, hours: { startSec: 0, endSec: 86_400 } })
        .expect(201)
    ).body.id;
    await request(h.app).post('/api/v1/products').set(admin).send({ sku: 'BOX', name: 'Box', weightG: 5_000, volumeCm3: 20_000 }).expect(201);
    await request(h.app)
      .post('/api/v1/vehicles')
      .set(admin)
      .send({
        name: 'Van',
        depotWarehouseId: wh,
        driverId: driver.userId,
        capacity: { weightG: 100_000, volumeCm3: 1_000_000 },
        shift: { startSec: 8 * 3600, endSec: 20 * 3600 },
      })
      .expect(201);

    // 2. Stock receipt (warehouse operator).
    await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(operator)
      .send({ warehouseId: wh, sku: 'BOX', delta: 10, reason: 'RECEIPT' })
      .expect(201);

    // 3. Order intake and reservation (dispatcher).
    const order = (
      await request(h.app)
        .post('/api/v1/orders')
        .set(dispatcher)
        .send({
          externalRef: 'E2E-1',
          destination: { nodeId: graph.nodes[18]!.id },
          items: [{ sku: 'BOX', quantity: 3 }],
          window: { earliest: day(9), latest: day(17) },
          priority: 8,
        })
        .expect(201)
    ).body;
    const reserved = await request(h.app).post(`/api/v1/orders/${order.id}/reserve`).set(dispatcher).send({}).expect(200);
    expect(reserved.body.order.status).toBe('RESERVED');

    // 4–5. Plan asynchronously; candidate is validated and compared with the baseline.
    const plan = await generatePlan(h);
    expect(plan.status).toBe('CANDIDATE');
    expect(plan.validation.passed).toBe(true);
    expect(plan.unserved).toEqual([]);

    // 6. Approval revalidates versions and commits assignments.
    const approved = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(dispatcher).send({ version: plan.version }).expect(200);
    expect(approved.body.status).toBe('APPROVED');

    // Dispatch consumes stock exactly once.
    await request(h.app).post(`/api/v1/plans/${plan.id}/dispatch`).set(dispatcher).set('Idempotency-Key', 'e2e-dispatch-1').expect(200);
    const stock = (await Inventory.findOne({ warehouseId: wh, sku: 'BOX' }).lean())!;
    expect(stock).toMatchObject({ onHand: 7, reserved: 0 });

    // 7. Driver acknowledges, starts, arrives and completes.
    const trips = (await request(h.app).get('/api/v1/trips').set(auth(driver.token)).expect(200)).body.items;
    expect(trips).toHaveLength(1);
    const trip = trips[0];
    const stopId = trip.stops[0]._id;
    let seq = 0;
    const event = (type: string, extra: Record<string, unknown> = {}) =>
      request(h.app)
        .post(`/api/v1/trips/${trip.id}/events`)
        .set(auth(driver.token))
        .send({ sequence: seq++, type, observedAt: day(10), ...extra })
        .expect(200);
    await event('ACKNOWLEDGE');
    await event('START');
    await event('POSITION', { location: { lat: depot.lat, lng: depot.lng } });
    await event('ARRIVE', { stopId });
    const done = await event('COMPLETE', { stopId });
    expect(done.body.trip.status).toBe('COMPLETED');

    const final = (await request(h.app).get(`/api/v1/orders/${order.id}`).set(dispatcher).expect(200)).body;
    expect(final.status).toBe('DELIVERED');
    const finalPlan = (await request(h.app).get(`/api/v1/plans/${plan.id}`).set(dispatcher).expect(200)).body;
    expect(finalPlan.status).toBe('COMPLETED');

    // Dashboard reflects the delivery (analyst role).
    const analyst = auth((await h.userToken('ANALYST')).token);
    const summary = (await request(h.app).get('/api/v1/analytics/summary').set(analyst).expect(200)).body;
    expect(summary.orders.delivered).toBe(1);
    expect(summary.onTimeRate).toBe(1);
    expect(summary.stock[0]).toMatchObject({ onHand: 7, reserved: 0, available: 7 });

    // Audit trail records every transition.
    const audit = (await request(h.app).get('/api/v1/audit?limit=100').set(admin).expect(200)).body.items.map(
      (e: { eventType: string }) => e.eventType,
    );
    for (const t of ['order.created', 'order.reserved', 'plan.approved', 'plan.dispatched', 'order.delivered', 'plan.completed']) {
      expect(audit).toContain(t);
    }
  });

  it('demo: a graph change after planning makes the candidate stale', async () => {
    const admin = auth(h.adminToken);
    const order = (
      await request(h.app)
        .post('/api/v1/orders')
        .set(admin)
        .send({
          externalRef: 'E2E-2',
          destination: { nodeId: 'g2_2' },
          items: [{ sku: 'BOX', quantity: 1 }],
          window: { earliest: day(9), latest: day(17) },
        })
        .expect(201)
    ).body;
    await request(h.app).post(`/api/v1/orders/${order.id}/reserve`).set(admin).send({}).expect(200);
    const plan = await generatePlan(h);
    expect(plan.status).toBe('CANDIDATE');
    const leg = plan.candidate.routes[0].legs[0].nodes;
    await request(h.app).post('/api/v1/graphs/edges/status').set(admin).send({ from: leg[0], to: leg[1], disabled: true }).expect(201);
    const res = await request(h.app).post(`/api/v1/plans/${plan.id}/approve`).set(admin).send({ version: plan.version }).expect(409);
    expect(res.body.details.reasons).toContainEqual(expect.objectContaining({ entity: 'graph' }));
  });
});
