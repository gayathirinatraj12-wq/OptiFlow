import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { io as connect } from 'socket.io-client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Order, Plan, Tenant, Trip, Vehicle, Warehouse } from '../db/models.js';
import { createLogger } from '../logger.js';
import { attachRealtime } from '../realtime.js';
import { inlineSolver } from '../services/solver.js';
import {
  auth,
  createHarness,
  day,
  generatePlan,
  seedPlanningScenario,
  type Harness,
} from '../test/harness.js';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h?.close();
});
const a = () => auth(h.adminToken);

describe('review regressions', () => {
  it('serializes driver reassignment against plan approval', async () => {
    await seedPlanningScenario(h, 3);
    const driver = await h.userToken('DRIVER');
    const plan = await generatePlan(h);
    const vehicleId = plan.candidate.routes[0].vehicleId as string;
    const vehicle = (await Vehicle.findById(vehicleId).lean())!;
    const [approval, edit] = await Promise.all([
      request(h.app)
        .post(`/api/v1/plans/${plan.id}/approve`)
        .set(a())
        .send({ version: plan.version }),
      request(h.app)
        .patch(`/api/v1/vehicles/${vehicleId}`)
        .set(a())
        .send({ version: vehicle.version, driverId: driver.userId }),
    ]);
    expect([200, 409]).toContain(approval.status);
    expect([200, 409, 422]).toContain(edit.status);
    expect([approval, edit].filter((response) => response.status === 200)).toHaveLength(1);
    const trip = await Trip.findOne({ planId: plan.id, vehicleId }).lean();
    if (trip)
      expect(String(trip.driverId)).toBe(
        String((await Vehicle.findById(vehicleId).lean())!.driverId),
      );
  });

  it('recovers an expired execution lease without letting the old solver overwrite the result', async () => {
    await seedPlanningScenario(h, 3);
    h.services.setQueue({
      enqueuePlan: async () => {},
      enqueueBenchmark: async () => {},
      enqueueSimulation: async () => {},
      close: async () => {},
    });
    const plan = (
      await request(h.app)
        .post('/api/v1/plans')
        .set(a())
        .send({ planningDate: day(0) })
        .expect(202)
    ).body;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const old = h.services.planning.runPlanJob(plan.id, async (input) => {
      entered();
      await gate;
      return inlineSolver(input);
    });
    let version = -1;
    try {
      await started;
      await Plan.updateOne({ _id: plan.id }, { jobLeaseUntil: new Date(0) });
      await h.services.planning.runPlanJob(plan.id, inlineSolver);
      const recovered = (await Plan.findById(plan.id).lean())!;
      expect(recovered.status).toBe('CANDIDATE');
      version = recovered.version;
    } finally {
      release();
      await old;
    }
    expect((await Plan.findById(plan.id).lean())!.version).toBe(version);
  });
  it.each(['deactivate', 'downgrade'] as const)(
    'rejects new socket access with an old token after %s',
    async (change) => {
      const user = await h.userToken('DISPATCHER');
      await request(h.app)
        .patch(`/api/v1/users/${user.userId}`)
        .set(a())
        .send({ version: 0, ...(change === 'deactivate' ? { active: false } : { role: 'DRIVER' }) })
        .expect(200);
      const server = createServer();
      const rt = attachRealtime(server, {
        secret: h.config.JWT_ACCESS_SECRET,
        corsOrigins: [],
        logger: createLogger('silent'),
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const socket = connect(url, {
        auth: { token: user.token },
        transports: ['websocket'],
        reconnection: false,
      });
      try {
        const outcome = await new Promise<string>((resolve) => {
          socket.once('connect_error', (error) => resolve(error.message));
          socket.once('connect', () => resolve('connected'));
        });
        expect(outcome).toBe('unauthenticated');
      } finally {
        socket.close();
        await rt.io.close();
      }
    },
  );

  it.each(['cancel', 'complete'] as const)(
    'permits driver reassignment after trips %s',
    async (ending) => {
      await seedPlanningScenario(h, 3);
      const driver = await h.userToken('DRIVER');
      const plan = await generatePlan(h);
      const approved = (
        await request(h.app)
          .post(`/api/v1/plans/${plan.id}/approve`)
          .set(a())
          .send({ version: plan.version })
          .expect(200)
      ).body;
      const trip = (await Trip.findOne({ planId: plan.id }).lean())!;
      if (ending === 'cancel') {
        await request(h.app)
          .post(`/api/v1/plans/${plan.id}/cancel`)
          .set(a())
          .send({ version: approved.version })
          .expect(200);
      } else {
        await request(h.app)
          .post(`/api/v1/plans/${plan.id}/dispatch`)
          .set(a())
          .set('Idempotency-Key', randomUUID())
          .expect(200);
        for (const t of await Trip.find({ planId: plan.id }).lean()) {
          await h.services.trips.simulateTrip(h.tenantId, String(t._id));
        }
        expect((await Plan.findById(plan.id).lean())!.status).toBe('COMPLETED');
      }
      const vehicle = (await Vehicle.findById(trip.vehicleId).lean())!;
      await request(h.app)
        .patch(`/api/v1/vehicles/${vehicle._id}`)
        .set(a())
        .send({ version: vehicle.version, driverId: driver.userId })
        .expect(200);
      expect(String((await Vehicle.findById(vehicle._id).lean())!.driverId)).toBe(driver.userId);
    },
  );
  it.each(['deactivate', 'downgrade', 'remove-tenant'] as const)(
    'removes HTTP access after %s',
    async (change) => {
      const user = await h.userToken('DISPATCHER');
      await request(h.app).get('/api/v1/orders').set(auth(user.token)).expect(200);
      if (change === 'remove-tenant') await Tenant.deleteOne({ _id: h.tenantId });
      else
        await request(h.app)
          .patch(`/api/v1/users/${user.userId}`)
          .set(a())
          .send({
            version: 0,
            ...(change === 'deactivate' ? { active: false } : { role: 'DRIVER' }),
          })
          .expect(200);
      const result = await request(h.app).get('/api/v1/orders').set(auth(user.token));
      expect(change === 'downgrade' ? [401, 403] : [401]).toContain(result.status);
    },
  );

  it.each(['deactivate', 'downgrade'] as const)(
    'blocks existing and new sockets after %s',
    async (change) => {
      const user = await h.userToken('DISPATCHER');
      const server = createServer();
      const rt = attachRealtime(server, {
        secret: h.config.JWT_ACCESS_SECRET,
        corsOrigins: [],
        logger: createLogger('silent'),
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const socket = connect(url, {
        auth: { token: user.token },
        transports: ['websocket'],
        reconnection: false,
      });
      let denied: ReturnType<typeof connect> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          socket.once('connect', resolve);
          socket.once('connect_error', reject);
        });
        const received: unknown[] = [];
        socket.on('inventory.changed', (event) => received.push(event));
        await request(h.app)
          .patch(`/api/v1/users/${user.userId}`)
          .set(a())
          .send({
            version: 0,
            ...(change === 'deactivate' ? { active: false } : { role: 'DRIVER' }),
          })
          .expect(200);
        await rt.emit({
          eventId: randomUUID(),
          type: 'inventory.changed',
          tenantId: h.tenantId,
          entityId: h.tenantId,
          version: 1,
          timestamp: new Date().toISOString(),
          data: {},
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(received).toEqual([]);
        await expect.poll(() => socket.connected, { timeout: 2000 }).toBe(false);
        denied = connect(url, {
          auth: { token: user.token },
          transports: ['websocket'],
          reconnection: false,
        });
        const outcome = await new Promise<string>((resolve) => {
          denied!.once('connect_error', (error) => resolve(error.message));
          denied!.once('connect', () => resolve('connected'));
        });
        expect(outcome).toBe('unauthenticated');
      } finally {
        socket.close();
        denied?.close();
        await rt.io.close();
      }
    },
  );

  it.each(['changed', 'legacy', 'deleted'])(
    'rejects %s warehouse snapshots without assignments',
    async (kind) => {
      const s = await seedPlanningScenario(h, 3);
      const plan = await generatePlan(h);
      if (kind === 'legacy')
        await Plan.updateOne({ _id: plan.id }, { $unset: { 'snapshotRefs.warehouses': 1 } });
      else if (kind === 'deleted') await Warehouse.deleteOne({ _id: s.warehouseId });
      else
        await request(h.app)
          .patch(`/api/v1/warehouses/${s.warehouseId}`)
          .set(a())
          .send({ version: 0, nodeId: 'g5_5' })
          .expect(200);
      const res = await request(h.app)
        .post(`/api/v1/plans/${plan.id}/approve`)
        .set(a())
        .send({ version: plan.version })
        .expect(409);
      expect(res.body.details.reasons).toContainEqual(
        expect.objectContaining({ entity: 'warehouse' }),
      );
      expect(await Trip.countDocuments({ planId: plan.id })).toBe(0);
      expect(await Order.countDocuments({ status: 'PLANNED' })).toBe(0);
      expect(await Vehicle.countDocuments({ status: 'ASSIGNED' })).toBe(0);
    },
  );

  it('rejects driver changes on live trips and permits them after cancellation', async () => {
    await seedPlanningScenario(h, 3);
    const driver = await h.userToken('DRIVER');
    const plan = await generatePlan(h);
    const approved = (
      await request(h.app)
        .post(`/api/v1/plans/${plan.id}/approve`)
        .set(a())
        .send({ version: plan.version })
        .expect(200)
    ).body;
    const trip = (await Trip.findOne({ planId: plan.id }).lean())!;
    const vehicle = (await Vehicle.findById(trip.vehicleId).lean())!;
    await request(h.app)
      .patch(`/api/v1/vehicles/${vehicle._id}`)
      .set(a())
      .send({ version: vehicle.version, driverId: driver.userId })
      .expect(422);
    expect(String((await Trip.findById(trip._id).lean())!.driverId)).toBe(String(trip.driverId));
    await request(h.app)
      .post(`/api/v1/plans/${plan.id}/cancel`)
      .set(a())
      .send({ version: approved.version })
      .expect(200);
    const released = (await Vehicle.findById(trip.vehicleId).lean())!;
    await request(h.app)
      .patch(`/api/v1/vehicles/${vehicle._id}`)
      .set(a())
      .send({ version: released.version, driverId: driver.userId })
      .expect(200);
  });

  it.each([false, true])('runs real BullMQ retries; exhaust=%s', async (exhaust) => {
    await seedPlanningScenario(h, 3);
    h.services.setQueue({
      enqueuePlan: async () => {},
      enqueueBenchmark: async () => {},
      enqueueSimulation: async () => {},
      close: async () => {},
    });
    const plan = (
      await request(h.app)
        .post('/api/v1/plans')
        .set(a())
        .send({ planningDate: day(0) })
        .expect(202)
    ).body;
    const name = `review-${randomUUID()}`;
    const connection = { url: h.config.REDIS_URL };
    const queue = new Queue(name, { connection });
    const events = new QueueEvents(name, { connection });
    let calls = 0;
    const worker = new Worker<{ planId: string }>(
      name,
      (job) =>
        h.services.planning.runPlanJob(job.data.planId, async (input) => {
          calls++;
          if (exhaust || calls === 1) throw new Error('temporary failure');
          return inlineSolver(input);
        }),
      { connection },
    );
    try {
      await events.waitUntilReady();
      const job = await queue.add(
        'plan',
        { planId: plan.id },
        { attempts: 3, backoff: { type: 'fixed', delay: 20 } },
      );
      const finished = job.waitUntilFinished(events, 15_000);
      if (exhaust) await expect(finished).rejects.toThrow('temporary failure');
      else await finished;
      expect(calls).toBe(exhaust ? 3 : 2);
      expect((await Plan.findById(plan.id).lean())!.status).toBe(exhaust ? 'FAILED' : 'CANDIDATE');
    } finally {
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('does not run the solver concurrently for duplicate executions of one plan', async () => {
    await seedPlanningScenario(h, 3);
    h.services.setQueue({
      enqueuePlan: async () => {},
      enqueueBenchmark: async () => {},
      enqueueSimulation: async () => {},
      close: async () => {},
    });
    const plan = (
      await request(h.app)
        .post('/api/v1/plans')
        .set(a())
        .send({ planningDate: day(0) })
        .expect(202)
    ).body;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    const solver: typeof inlineSolver = async (input) => {
      calls++;
      maxActive = Math.max(maxActive, ++active);
      try {
        await gate;
        return await inlineSolver(input);
      } finally {
        active--;
      }
    };
    const first = h.services.planning.runPlanJob(plan.id, solver);
    let second: Promise<void> | undefined;
    try {
      await expect.poll(() => calls).toBe(1);
      second = h.services.planning.runPlanJob(plan.id, solver);
      // Let the duplicate reach its claim while the original solver is held open.
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      release();
      await Promise.allSettled([first, ...(second ? [second] : [])]);
    }
    expect(maxActive).toBe(1);
    expect(calls).toBe(1);
    expect((await Plan.findById(plan.id).lean())!.status).toBe('CANDIDATE');
  });

  it('keeps a cancelled running plan cancelled when the solver finishes', async () => {
    await seedPlanningScenario(h, 3);
    h.services.setQueue({
      enqueuePlan: async () => {},
      enqueueBenchmark: async () => {},
      enqueueSimulation: async () => {},
      close: async () => {},
    });
    const plan = (
      await request(h.app)
        .post('/api/v1/plans')
        .set(a())
        .send({ planningDate: day(0) })
        .expect(202)
    ).body;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = h.services.planning.runPlanJob(plan.id, async (input) => {
      entered();
      await gate;
      return inlineSolver(input);
    });
    try {
      await started;
      const current = (await Plan.findById(plan.id).lean())!;
      await request(h.app)
        .post(`/api/v1/plans/${plan.id}/cancel`)
        .set(a())
        .send({ version: current.version })
        .expect(200);
    } finally {
      release();
      await running;
    }
    expect((await Plan.findById(plan.id).lean())!.status).toBe('CANCELLED');
  });
});
