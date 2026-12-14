import { randomBytes } from 'node:crypto';
import type { Role } from '@optiflow/contracts';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express, Router } from 'express';
import { createApp } from '../app.js';
import { loadConfig, type Config } from '../config.js';
import { connectMongo } from '../db/connection.js';
import { User } from '../db/models.js';
import { createLogger } from '../logger.js';
import { InlineJobQueue } from '../queue.js';
import { inlineBenchmarkExecutor } from '../services/benchmarks.service.js';
import { createServices, type Services } from '../services/container.js';
import { inlineSolver } from '../services/solver.js';
import { createRng, gridCity } from '@optiflow/algorithms';

export const TEST_PASSWORD = 'correct-horse-battery-staple';

export interface Harness {
  app: Express;
  services: Services;
  config: Config;
  dbName: string;
  tenantSlug: string;
  tenantId: string;
  adminToken: string;
  /** In-process job queue; `await h.queue.drain()` waits for queued plans/benchmarks/simulations. */
  queue: InlineJobQueue;
  /** Creates a user with the given role in the main tenant and returns an access token. */
  userToken(role: Role, email?: string): Promise<{ token: string; userId: string }>;
  login(tenant: string, email: string): Promise<string>;
  close(): Promise<void>;
}

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    MONGO_URI: process.env.MONGO_URI ?? 'mongodb://localhost:27017/?replicaSet=rs0&directConnection=true',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    BCRYPT_COST: '4',
    LOG_LEVEL: 'silent',
    LOGIN_RATE_LIMIT: '1000',
    ...overrides,
  });
}

/** Boots an app against a fresh, uniquely named database and bootstraps one tenant + admin. */
export async function createHarness(
  opts: { config?: Record<string, string>; extraRouters?: (s: Services) => Router[] } = {},
): Promise<Harness> {
  const config = testConfig(opts.config);
  const dbName = `optiflow_test_${randomBytes(6).toString('hex')}`;
  await connectMongo(config.MONGO_URI, dbName);
  const services = createServices(config);
  const queue = new InlineJobQueue(createLogger('silent'));
  queue.bind({
    plan: (id) => services.planning.runPlanJob(id, inlineSolver, { maxAttempts: 1 }),
    benchmark: (id) => services.benchmarks.runJob(id, inlineBenchmarkExecutor),
    simulation: (job) => services.trips.simulateTrip(job.tenantId, job.tripId, 0),
  });
  services.setQueue(queue);
  const app = createApp({
    services,
    logger: createLogger('silent'),
    extraRouters: opts.extraRouters?.(services) ?? [],
  });
  const tenantSlug = `t-${randomBytes(3).toString('hex')}`;
  const { tenantId } = await services.auth.bootstrapTenant(tenantSlug, 'Test Tenant', {
    email: 'admin@example.test',
    name: 'Admin',
    password: TEST_PASSWORD,
  });

  const login = async (tenant: string, email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ tenant, email, password: TEST_PASSWORD });
    if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.accessToken as string;
  };
  const adminToken = await login(tenantSlug, 'admin@example.test');

  return {
    app,
    services,
    config,
    dbName,
    tenantSlug,
    tenantId,
    adminToken,
    queue,
    login,
    async userToken(role, email) {
      const address = email ?? `${role.toLowerCase()}-${randomBytes(3).toString('hex')}@example.test`;
      const user = await User.create({
        tenantId: new mongoose.Types.ObjectId(tenantId),
        email: address,
        name: role,
        role,
        passwordHash: await services.auth.hashPassword(TEST_PASSWORD),
      });
      return { token: await login(tenantSlug, address), userId: String(user._id) };
    },
    async close() {
      await queue.drain();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/**
 * Small road network: a two-way line A—B—C plus an island node I that is geographically
 * closest to C but has no roads to it.
 */
export const lineGraph = {
  name: 'line',
  nodes: [
    { id: 'A', lat: 0, lng: 0 },
    { id: 'B', lat: 0, lng: 0.01 },
    { id: 'C', lat: 0, lng: 0.02 },
    { id: 'I', lat: 0, lng: 0.0205 },
  ],
  edges: [
    { from: 'A', to: 'B', distanceM: 1200, travelSec: 120, bidirectional: true },
    { from: 'B', to: 'C', distanceM: 1200, travelSec: 120, bidirectional: true },
  ],
};

export const day = (h: number) => new Date(Date.UTC(2026, 11, 15, h)).toISOString();

/** Imports the line graph, two warehouses (A and the island), a product, and stock. */
export async function seedBasics(h: Harness, stock = { A: 10, I: 10 }) {
  const a = auth(h.adminToken);
  await request(h.app).post('/api/v1/graphs/import').set(a).send(lineGraph).expect(201);
  const wh = async (name: string, nodeId: string, lng: number) =>
    (
      await request(h.app)
        .post('/api/v1/warehouses')
        .set(a)
        .send({ name, nodeId, location: { lat: 0, lng }, hours: { startSec: 0, endSec: 86_400 } })
        .expect(201)
    ).body.id as string;
  const whA = await wh('Main', 'A', 0);
  const whI = await wh('Island', 'I', 0.0205);
  await request(h.app)
    .post('/api/v1/products')
    .set(a)
    .send({ sku: 'SKU-1', name: 'Box', weightG: 1000, volumeCm3: 2000 })
    .expect(201);
  for (const [warehouseId, qty] of [
    [whA, stock.A],
    [whI, stock.I],
  ] as const) {
    if (qty > 0) {
      await request(h.app)
        .post('/api/v1/inventory/adjustments')
        .set(a)
        .send({ warehouseId, sku: 'SKU-1', delta: qty, reason: 'RECEIPT' })
        .expect(201);
    }
  }
  return { whA, whI };
}

export interface PlanningScenario {
  warehouseId: string;
  vehicles: { id: string; driverId: string; driverToken: string }[];
  orderIds: string[];
}

/**
 * Planning scenario over a 6×6 grid city: one depot, two vehicles with drivers, stock for
 * every order, and `orders` reserved orders spread over the grid.
 */
export async function seedPlanningScenario(h: Harness, orders = 8): Promise<PlanningScenario> {
  const a = auth(h.adminToken);
  const graph = gridCity(createRng(7), 6, 6);
  await request(h.app).post('/api/v1/graphs/import').set(a).send({ name: 'grid', ...graph }).expect(201);
  const depot = graph.nodes[0]!;
  const warehouseId = (
    await request(h.app)
      .post('/api/v1/warehouses')
      .set(a)
      .send({ name: 'Depot', nodeId: depot.id, location: { lat: depot.lat, lng: depot.lng }, hours: { startSec: 0, endSec: 86_400 } })
      .expect(201)
  ).body.id as string;
  await request(h.app).post('/api/v1/products').set(a).send({ sku: 'PARCEL', name: 'Parcel', weightG: 2_000, volumeCm3: 10_000 }).expect(201);
  await request(h.app)
    .post('/api/v1/inventory/adjustments')
    .set(a)
    .send({ warehouseId, sku: 'PARCEL', delta: 1_000, reason: 'RECEIPT' })
    .expect(201);
  const vehicles: PlanningScenario['vehicles'] = [];
  for (let i = 0; i < 2; i++) {
    const driver = await h.userToken('DRIVER');
    const id = (
      await request(h.app)
        .post('/api/v1/vehicles')
        .set(a)
        .send({
          name: `Van ${i + 1}`,
          depotWarehouseId: warehouseId,
          driverId: driver.userId,
          capacity: { weightG: 500_000, volumeCm3: 5_000_000 },
          shift: { startSec: 8 * 3600, endSec: 20 * 3600 },
          costPerKmMinor: 30,
          fixedCostMinor: 2_000,
        })
        .expect(201)
    ).body.id as string;
    vehicles.push({ id, driverId: driver.userId, driverToken: driver.token });
  }
  const orderIds: string[] = [];
  for (let i = 0; i < orders; i++) {
    const node = graph.nodes[5 + ((i * 7) % 30)]!;
    const o = await request(h.app)
      .post('/api/v1/orders')
      .set(a)
      .send({
        externalRef: `PLAN-${i}`,
        destination: { nodeId: node.id, address: `${i} Private Street` },
        items: [{ sku: 'PARCEL', quantity: 1 + (i % 3) }],
        window: { earliest: day(9), latest: day(17) },
        priority: 1 + (i % 10),
      })
      .expect(201);
    await request(h.app).post(`/api/v1/orders/${o.body.id}/reserve`).set(a).send({}).expect(200);
    orderIds.push(o.body.id as string);
  }
  return { warehouseId, vehicles, orderIds };
}

/** Creates a plan, waits for the job, and returns the stored plan. */
export async function generatePlan(h: Harness, body: Record<string, unknown> = {}) {
  const created = await request(h.app)
    .post('/api/v1/plans')
    .set(auth(h.adminToken))
    .send({ planningDate: day(0), deadlineMs: 5_000, ...body })
    .expect(202);
  await h.queue.drain();
  return (await request(h.app).get(`/api/v1/plans/${created.body.id}`).set(auth(h.adminToken)).expect(200)).body;
}

export function orderBody(ref: string, extra: Record<string, unknown> = {}) {
  return {
    externalRef: ref,
    destination: { nodeId: 'C' },
    items: [{ sku: 'SKU-1', quantity: 1 }],
    window: { earliest: day(9), latest: day(17) },
    ...extra,
  };
}
