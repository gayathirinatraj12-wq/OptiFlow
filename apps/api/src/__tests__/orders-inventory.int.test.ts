import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Inventory, Reservation, StockLedger } from '../db/models.js';
import { auth, createHarness, orderBody, seedBasics, type Harness } from '../test/harness.js';

let h: Harness;
let ids: { whA: string; whI: string };
beforeAll(async () => {
  h = await createHarness();
  ids = await seedBasics(h, { A: 1, I: 10 });
});
afterAll(async () => h?.close());

const a = () => auth(h.adminToken);
const inv = async (warehouseId: string) =>
  (await Inventory.findOne({ warehouseId, sku: 'SKU-1' }).lean())!;

describe('orders (FR-01)', () => {
  it('AC-02: creating the same external reference twice is idempotent', async () => {
    const first = await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('DUP-1')).expect(201);
    const second = await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('DUP-1')).expect(200);
    expect(second.body.id).toBe(first.body.id);
    const imported = await request(h.app)
      .post('/api/v1/orders/import')
      .set(a())
      .send({ rows: [orderBody('DUP-1'), orderBody('IMP-2'), { externalRef: 'BAD' }, orderBody('IMP-2')] })
      .expect(200);
    expect(imported.body).toMatchObject({ created: 1, duplicates: 2, failed: 1 });
    expect(imported.body.errors[0]).toMatchObject({ row: 2, externalRef: 'BAD' });
    const list = await request(h.app).get('/api/v1/orders?externalRef=DUP-1').set(a()).expect(200);
    expect(list.body.items).toHaveLength(1);
  });

  it('rejects unknown SKUs and unknown destination nodes', async () => {
    const r1 = await request(h.app)
      .post('/api/v1/orders')
      .set(a())
      .send(orderBody('BAD-SKU', { items: [{ sku: 'NOPE', quantity: 1 }] }))
      .expect(400);
    expect(r1.body.details).toEqual({ missing: ['NOPE'] });
    await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('BAD-NODE', { destination: { nodeId: 'ZZ' } })).expect(400);
  });

  it('computes weight/volume and snaps coordinates to the nearest node', async () => {
    const res = await request(h.app)
      .post('/api/v1/orders')
      .set(a())
      .send(orderBody('SNAP', { destination: { location: { lat: 0, lng: 0.0099 } }, items: [{ sku: 'SKU-1', quantity: 3 }] }))
      .expect(201);
    expect(res.body.destination.nodeId).toBe('B');
    expect(res.body).toMatchObject({ weightG: 3000, volumeCm3: 6000, status: 'PENDING' });
  });

  it('rejects stale versions on edit', async () => {
    const o = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('EDIT')).expect(201)).body;
    await request(h.app).patch(`/api/v1/orders/${o.id}`).set(a()).send({ version: o.version, priority: 9 }).expect(200);
    const stale = await request(h.app).patch(`/api/v1/orders/${o.id}`).set(a()).send({ version: o.version, priority: 1 }).expect(409);
    expect(stale.body.code).toBe('STALE_VERSION');
  });
});

describe('reservations (FR-02, FR-03)', () => {
  it('AC-03: an unreachable warehouse is excluded even when geographically closest', async () => {
    const o = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('NEAR')).expect(201)).body;
    const res = await request(h.app).post(`/api/v1/orders/${o.id}/reserve`).set(a()).send({}).expect(200);
    expect(res.body.warehouse.warehouseId).toBe(ids.whA);
    expect(res.body.order.status).toBe('RESERVED');
    // Release it again so stock at A is back to 1 for the race test.
    await request(h.app).post(`/api/v1/orders/${o.id}/cancel`).set(a()).send({ version: res.body.order.version }).expect(200);
  });

  it('AC-01: two concurrent orders competing for the last unit cannot both reserve it', async () => {
    // Force both onto warehouse A, which has exactly one unit.
    const o1 = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('RACE-1')).expect(201)).body;
    const o2 = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('RACE-2')).expect(201)).body;
    const before = await inv(ids.whA);
    expect(before.onHand - before.reserved).toBe(1);
    const [r1, r2] = await Promise.all([
      request(h.app).post(`/api/v1/orders/${o1.id}/reserve`).set(a()).send({ warehouseId: ids.whA }),
      request(h.app).post(`/api/v1/orders/${o2.id}/reserve`).set(a()).send({ warehouseId: ids.whA }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.code).toBe('INSUFFICIENT_STOCK');
    const after = await inv(ids.whA);
    expect(after.reserved).toBe(1);
    expect(after.onHand).toBe(1);
    expect(await Reservation.countDocuments({ warehouseId: ids.whA, status: 'ACTIVE' })).toBe(1);
  });

  it('AC-04: cancelling a reserved order releases exactly its quantity, once', async () => {
    const o = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('CANCEL', { items: [{ sku: 'SKU-1', quantity: 4 }] })).expect(201)).body;
    const reserved = await request(h.app).post(`/api/v1/orders/${o.id}/reserve`).set(a()).send({ warehouseId: ids.whI });
    // Island warehouse is unreachable, so an explicit request for it is refused.
    expect(reserved.status).toBe(422);

    const viaBest = await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(a())
      .send({ warehouseId: ids.whA, sku: 'SKU-1', delta: 10, reason: 'RECEIPT' })
      .expect(201);
    expect(viaBest.body.available).toBe(10);
    const r = await request(h.app).post(`/api/v1/orders/${o.id}/reserve`).set(a()).send({}).expect(200);
    expect((await inv(ids.whA)).reserved).toBe(1 + 4);

    const cancelled = await request(h.app)
      .post(`/api/v1/orders/${o.id}/cancel`)
      .set(a())
      .send({ version: r.body.order.version })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect((await inv(ids.whA)).reserved).toBe(1);
    // Second cancel is rejected and does not touch stock.
    await request(h.app).post(`/api/v1/orders/${o.id}/cancel`).set(a()).send({ version: cancelled.body.version }).expect(422);
    expect((await inv(ids.whA)).reserved).toBe(1);
    expect(await StockLedger.countDocuments({ orderId: o.id, reason: 'RELEASE' })).toBe(1);
  });

  it('expires reservations transactionally and returns orders to PENDING', async () => {
    const o = (await request(h.app).post('/api/v1/orders').set(a()).send(orderBody('EXPIRE')).expect(201)).body;
    await request(h.app).post(`/api/v1/orders/${o.id}/reserve`).set(a()).send({ ttlSec: 1 }).expect(200);
    const before = (await inv(ids.whA)).reserved;
    const released = await h.services.inventory.releaseExpired(new Date(Date.now() + 5_000));
    expect(released).toBeGreaterThanOrEqual(1);
    expect((await inv(ids.whA)).reserved).toBe(before - 1);
    const after = await request(h.app).get(`/api/v1/orders/${o.id}`).set(a()).expect(200);
    expect(after.body.status).toBe('PENDING');
    expect(await StockLedger.countDocuments({ orderId: o.id, reason: 'EXPIRE' })).toBe(1);
  });

  it('refuses adjustments that would take stock below the reserved quantity', async () => {
    const cur = await inv(ids.whA);
    const res = await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(a())
      .send({ warehouseId: ids.whA, sku: 'SKU-1', delta: -(cur.onHand - cur.reserved + 1), reason: 'DAMAGE' })
      .expect(409);
    expect(res.body.code).toBe('INSUFFICIENT_STOCK');
  });

  it('replays an idempotent request instead of repeating it', async () => {
    const body = { warehouseId: ids.whA, sku: 'SKU-1', delta: 2, reason: 'RECEIPT' };
    const first = await request(h.app).post('/api/v1/inventory/adjustments').set(a()).set('Idempotency-Key', 'adj-key-0001').send(body).expect(201);
    const again = await request(h.app).post('/api/v1/inventory/adjustments').set(a()).set('Idempotency-Key', 'adj-key-0001').send(body).expect(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect((await inv(ids.whA)).onHand).toBe(first.body.onHand);
    await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(a())
      .set('Idempotency-Key', 'adj-key-0001')
      .send({ ...body, delta: 3 })
      .expect(409);
  });
});

describe('authorization and tenant isolation', () => {
  it('denies roles outside their permissions', async () => {
    const analyst = await h.userToken('ANALYST');
    await request(h.app).post('/api/v1/orders').set(auth(analyst.token)).send(orderBody('ANALYST')).expect(403);
    const driver = await h.userToken('DRIVER');
    await request(h.app).get('/api/v1/orders').set(auth(driver.token)).expect(403);
    const operator = await h.userToken('WAREHOUSE_OPERATOR');
    await request(h.app)
      .post('/api/v1/inventory/adjustments')
      .set(auth(operator.token))
      .send({ warehouseId: ids.whA, sku: 'SKU-1', delta: 1, reason: 'RECEIPT' })
      .expect(201);
  });

  it('never exposes another tenant’s records', async () => {
    const other = await h.services.auth.bootstrapTenant('other-tenant', 'Other', {
      email: 'admin@other.test',
      name: 'Other admin',
      password: 'correct-horse-battery-staple',
    });
    expect(other.tenantId).not.toBe(h.tenantId);
    const otherToken = await h.login('other-tenant', 'admin@other.test');
    const mine = (await request(h.app).get('/api/v1/orders?externalRef=DUP-1').set(a()).expect(200)).body.items[0];
    await request(h.app).get(`/api/v1/orders/${mine.id}`).set(auth(otherToken)).expect(404);
    const list = await request(h.app).get('/api/v1/orders').set(auth(otherToken)).expect(200);
    expect(list.body.items).toEqual([]);
    await request(h.app).post(`/api/v1/orders/${mine.id}/cancel`).set(auth(otherToken)).send({ version: mine.version }).expect(404);
    const warehouses = await request(h.app).get('/api/v1/warehouses').set(auth(otherToken)).expect(200);
    expect(warehouses.body.items).toEqual([]);
  });

  it('paginates with a cursor and bounded limits', async () => {
    const p1 = await request(h.app).get('/api/v1/orders?limit=2').set(a()).expect(200);
    expect(p1.body.items).toHaveLength(2);
    const p2 = await request(h.app).get(`/api/v1/orders?limit=2&cursor=${p1.body.nextCursor}`).set(a()).expect(200);
    expect(p2.body.items[0].id).not.toBe(p1.body.items[0].id);
    await request(h.app).get('/api/v1/orders?limit=1000').set(a()).expect(400);
  });
});
