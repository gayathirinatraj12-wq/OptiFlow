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
import { createServices, type Services } from '../services/container.js';

export const TEST_PASSWORD = 'correct-horse-battery-staple';

export interface Harness {
  app: Express;
  services: Services;
  config: Config;
  dbName: string;
  tenantSlug: string;
  tenantId: string;
  adminToken: string;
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

export function orderBody(ref: string, extra: Record<string, unknown> = {}) {
  return {
    externalRef: ref,
    destination: { nodeId: 'C' },
    items: [{ sku: 'SKU-1', quantity: 1 }],
    window: { earliest: day(9), latest: day(17) },
    ...extra,
  };
}
