import { edgeStatusSchema, graphImportSchema, shortestRouteSchema } from '@optiflow/contracts';
import { Router } from 'express';
import { actorOf } from '../http/context.js';
import { rateLimit, requireRole, validateBody } from '../http/middleware.js';
import type { Services } from '../services/container.js';

export function graphRoutes(services: Services): Router {
  const router = Router();
  const { graphs, config } = services;
  const computeLimit = rateLimit({
    limit: config.COMPUTE_RATE_LIMIT,
    windowSec: 60,
    keyOf: (req) => `compute:${req.auth?.tenantId ?? req.ip}`,
  });

  router.get('/graphs', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await graphs.list(actorOf(req).tenantId));
  });
  router.get('/graphs/:id', requireRole('ADMIN', 'DISPATCHER', 'ANALYST', 'DRIVER'), async (req, res) => {
    const loaded = await graphs.load(actorOf(req).tenantId, req.params.id as string);
    res.json({ id: loaded.id, version: loaded.version, nodes: loaded.nodes, edges: loaded.edges });
  });
  router.post('/graphs/import', requireRole('ADMIN'), validateBody(graphImportSchema), async (req, res) => {
    res.status(201).json(await graphs.importGraph(actorOf(req), req.body));
  });
  router.post(
    '/graphs/edges/status',
    requireRole('ADMIN', 'DISPATCHER'),
    validateBody(edgeStatusSchema),
    async (req, res) => {
      res.status(201).json(await graphs.setEdgeStatus(actorOf(req), req.body.from, req.body.to, req.body.disabled));
    },
  );
  router.post(
    '/routes/shortest',
    requireRole('ADMIN', 'DISPATCHER', 'ANALYST'),
    computeLimit,
    validateBody(shortestRouteSchema),
    async (req, res) => {
      res.json(await graphs.shortestRoute(actorOf(req).tenantId, req.body));
    },
  );
  return router;
}
