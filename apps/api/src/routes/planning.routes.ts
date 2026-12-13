import {
  approvePlanSchema,
  createBenchmarkSchema,
  createPlanSchema,
  paginationQuerySchema,
  tripEventSchema,
  versionBodySchema,
} from '@optiflow/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { actorOf } from '../http/context.js';
import { idempotent, parseQuery, rateLimit, requireRole, validateBody } from '../http/middleware.js';
import type { Services } from '../services/container.js';

const tripListQuery = paginationQuerySchema.extend({
  planId: z.string().optional(),
  status: z.string().max(20).optional(),
});

export function planningRoutes(services: Services): Router {
  const router = Router();
  const { planning, trips, analytics, benchmarks, config } = services;
  const dispatchers = requireRole('ADMIN', 'DISPATCHER');
  const computeLimit = rateLimit({
    limit: config.COMPUTE_RATE_LIMIT,
    windowSec: 60,
    keyOf: (req) => `plan:${req.auth?.tenantId ?? req.ip}`,
  });

  router.post('/plans', dispatchers, computeLimit, idempotent(), validateBody(createPlanSchema), async (req, res) => {
    res.status(202).json(await planning.createPlan(actorOf(req), req.body));
  });
  router.get('/plans', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await planning.list(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.get('/plans/:id', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await planning.get(actorOf(req), req.params.id as string));
  });
  router.get('/plans/:id/export', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const out = await planning.exportPlan(actorOf(req), req.params.id as string, format);
    res.type(out.contentType).send(out.body);
  });
  router.post('/plans/:id/approve', dispatchers, idempotent(), validateBody(approvePlanSchema), async (req, res) => {
    res.json(await planning.approve(actorOf(req), req.params.id as string, req.body.version));
  });
  router.post('/plans/:id/dispatch', dispatchers, idempotent({ required: true }), async (req, res) => {
    res.json(await planning.dispatch(actorOf(req), req.params.id as string));
  });
  router.post('/plans/:id/cancel', dispatchers, validateBody(versionBodySchema), async (req, res) => {
    res.json(await planning.cancel(actorOf(req), req.params.id as string, req.body.version));
  });

  router.get('/trips', requireRole('ADMIN', 'DISPATCHER', 'ANALYST', 'DRIVER'), async (req, res) => {
    res.json(await trips.list(actorOf(req), parseQuery(req, tripListQuery)));
  });
  router.get('/trips/:id', requireRole('ADMIN', 'DISPATCHER', 'ANALYST', 'DRIVER'), async (req, res) => {
    res.json(await trips.get(actorOf(req), req.params.id as string));
  });
  router.post(
    '/trips/:id/events',
    requireRole('ADMIN', 'DISPATCHER', 'DRIVER'),
    idempotent(),
    validateBody(tripEventSchema),
    async (req, res) => {
      res.json(await trips.recordEvent(actorOf(req), req.params.id as string, req.body));
    },
  );
  router.post('/trips/:id/simulate', dispatchers, async (req, res) => {
    const actor = actorOf(req);
    await trips.get(actor, req.params.id as string); // existence + tenant check
    await services.queue().enqueueSimulation({
      tripId: req.params.id as string,
      tenantId: actor.tenantId,
      stepDelayMs: Math.min(Number(req.query.stepDelayMs ?? 250) || 0, 5_000),
    });
    res.status(202).json({ status: 'QUEUED' });
  });

  router.get('/analytics/summary', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await analytics.summary(actorOf(req)));
  });

  router.post(
    '/benchmarks',
    requireRole('ADMIN', 'DISPATCHER', 'ANALYST'),
    computeLimit,
    validateBody(createBenchmarkSchema),
    async (req, res) => {
      res.status(202).json(await benchmarks.create(actorOf(req), req.body));
    },
  );
  router.get('/benchmarks', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await benchmarks.list(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.get('/benchmarks/:id', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await benchmarks.get(actorOf(req), req.params.id as string));
  });

  router.get('/audit', requireRole('ADMIN'), async (req, res) => {
    res.json(await services.audit(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });

  return router;
}
