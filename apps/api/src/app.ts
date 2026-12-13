import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { isMongoReady } from './db/connection.js';
import { authenticate, errorHandler, notFoundHandler, requestId } from './http/middleware.js';
import { authRoutes } from './routes/auth.routes.js';
import { graphRoutes } from './routes/graph.routes.js';
import { masterDataRoutes } from './routes/master-data.routes.js';
import { ordersRoutes } from './routes/orders.routes.js';
import { planningRoutes } from './routes/planning.routes.js';
import type { Services } from './services/container.js';

export interface AppOptions {
  services: Services;
  logger: Logger;
  /** Extra authenticated routers (e.g. planning) mounted under /api/v1. */
  extraRouters?: Router[];
  /** Readiness probes beyond MongoDB (e.g. Redis). */
  readinessChecks?: Array<() => Promise<boolean> | boolean>;
}

export function createApp({ services, logger, extraRouters = [], readinessChecks = [] }: AppOptions): Express {
  const { config } = services;
  const app = express();
  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when a known proxy sits in front; otherwise clients could spoof
  // their IP and evade per-IP rate limits.
  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.CORS_ORIGINS.includes(origin)),
      credentials: true,
      allowedHeaders: ['content-type', 'authorization', 'idempotency-key', 'x-csrf-token', 'x-request-id'],
    }),
  );
  // Large bodies are accepted only where they are needed (graph and order imports).
  const bigJson = express.json({ limit: '25mb' });
  const smallJson = express.json({ limit: '256kb' });
  const BIG_BODY_PATHS = new Set(['/api/v1/graphs/import', '/api/v1/orders/import']);
  app.use((req, res, next) => (BIG_BODY_PATHS.has(req.path) ? bigJson : smallJson)(req, res, next));
  app.use(cookieParser());

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/readyz', async (_req, res) => {
    const checks = await Promise.all([isMongoReady(), ...readinessChecks.map((c) => c())]);
    const ready = checks.every(Boolean);
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
  });

  const api = express.Router();
  api.use('/auth', authRoutes(services));
  // Everything below requires a valid access token.
  api.use(authenticate(config.JWT_ACCESS_SECRET));
  api.use(masterDataRoutes(services));
  api.use(ordersRoutes(services));
  api.use(graphRoutes(services));
  api.use(planningRoutes(services));
  for (const r of extraRouters) api.use(r);
  app.use('/api/v1', api);

  app.use((req) => notFoundHandler(req));
  app.use(errorHandler(logger));
  return app;
}
