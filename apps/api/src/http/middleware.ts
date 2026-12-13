import { randomUUID, createHash } from 'node:crypto';
import {
  ErrorCode,
  InvalidTransitionError,
  type ErrorEnvelope,
  type Role,
} from '@optiflow/contracts';
import { GraphValidationError } from '@optiflow/algorithms';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Logger } from 'pino';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { IdempotencyKey } from '../db/models.js';
import { AppError, forbidden } from '../errors.js';
import { authOf } from './context.js';

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,100}$/;
/** An IN_PROGRESS idempotency key older than this is treated as abandoned (holder crashed). */
const IDEMPOTENCY_LOCK_MS = 60_000;

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  req.requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', req.requestId);
  next();
};

/** Verifies the bearer access token (HS256 only) and attaches the auth context. */
export function authenticate(secret: string): RequestHandler {
  return (req, _res, next) => {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) {
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'Missing bearer token');
    }
    try {
      const claims = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      if (typeof claims.sub !== 'string' || typeof claims.tid !== 'string' || typeof claims.role !== 'string') {
        throw new Error('malformed claims');
      }
      req.auth = { userId: claims.sub, tenantId: claims.tid, role: claims.role as Role };
    } catch {
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid or expired token');
    }
    next();
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!roles.includes(authOf(req).role)) throw forbidden();
    next();
  };
}

/** Parses and replaces req.body with the schema output; errors become 400 envelopes. */
export function validateBody<S extends ZodTypeAny>(schema: S): RequestHandler {
  return (req, _res, next) => {
    req.body = schema.parse(req.body ?? {}) as z.infer<S>;
    next();
  };
}

export function parseQuery<S extends ZodTypeAny>(req: Request, schema: S): z.infer<S> {
  return schema.parse(req.query) as z.infer<S>;
}

/**
 * Fixed-window rate limiter keyed by `keyOf(req)`. In-memory: correct for a single API
 * instance; a Redis-backed limiter (token bucket, PRD P1) is needed when scaling out.
 */
export function rateLimit(options: {
  limit: number;
  windowSec: number;
  keyOf: (req: Request) => string;
}): RequestHandler {
  const windows = new Map<string, { start: number; count: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = options.keyOf(req);
    let w = windows.get(key);
    if (!w || now - w.start >= options.windowSec * 1000) {
      w = { start: now, count: 0 };
      windows.set(key, w);
      if (windows.size > 50_000) {
        // Bound memory: drop expired windows.
        for (const [k, v] of windows) if (now - v.start >= options.windowSec * 1000) windows.delete(k);
      }
    }
    w.count++;
    const remaining = Math.max(0, options.limit - w.count);
    res.setHeader('ratelimit-limit', String(options.limit));
    res.setHeader('ratelimit-remaining', String(remaining));
    if (w.count > options.limit) {
      const retry = Math.ceil((w.start + options.windowSec * 1000 - now) / 1000);
      res.setHeader('retry-after', String(retry));
      throw new AppError(ErrorCode.RATE_LIMITED, 'Too many requests; try again later', { retryAfterSec: retry });
    }
    next();
  };
}

/**
 * Idempotency-Key support for mutating requests (PRD §10). The first request claims the key;
 * a repeat with the same body replays the stored response; a repeat with a different body is
 * a 409. Keys are scoped to tenant + user + method + path and expire after 24 h.
 */
export function idempotent(options: { required?: boolean } = {}): RequestHandler {
  return async (req, res, next) => {
    const key = req.header('idempotency-key');
    if (!key) {
      if (options.required) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'Idempotency-Key header is required');
      }
      return next();
    }
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Idempotency-Key must be 8–128 safe characters');
    }
    const auth = authOf(req);
    const scope = `${auth.tenantId}:${auth.userId}:${req.method}:${req.baseUrl}${req.path}:${key}`;
    const requestHash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const now = new Date();
    try {
      await IdempotencyKey.create({
        scope,
        requestHash,
        state: 'IN_PROGRESS',
        lockedAt: now,
        expiresAt: new Date(now.getTime() + 24 * 3600 * 1000),
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const existing = await IdempotencyKey.findOne({ scope }).lean();
      if (!existing) throw e;
      if (existing.requestHash !== requestHash) {
        throw new AppError(ErrorCode.IDEMPOTENCY_CONFLICT, 'Idempotency-Key was used with a different request');
      }
      if (existing.state === 'DONE') {
        res.setHeader('idempotent-replay', 'true');
        res.status(existing.responseStatus ?? 200).json(existing.responseBody);
        return;
      }
      // An IN_PROGRESS key whose holder crashed is reclaimed after the lock timeout; the
      // conditional update makes sure only one retry wins the takeover.
      const reclaimed = await IdempotencyKey.updateOne(
        { scope, state: 'IN_PROGRESS', lockedAt: { $lt: new Date(now.getTime() - IDEMPOTENCY_LOCK_MS) } },
        { lockedAt: now },
      );
      if (reclaimed.modifiedCount !== 1) {
        throw new AppError(ErrorCode.CONFLICT, 'A request with this Idempotency-Key is still in progress');
      }
    }
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const status = res.statusCode;
      // Only successful outcomes are replayed. Errors release the key so a retry (e.g. after
      // restocking or a transient failure) runs again instead of replaying the failure.
      const store =
        status < 400
          ? IdempotencyKey.updateOne({ scope }, { state: 'DONE', responseStatus: status, responseBody: body })
          : IdempotencyKey.deleteOne({ scope });
      store.then(
        () => originalJson(body),
        // If the outcome cannot be recorded, release the key rather than leave it locked.
        () => IdempotencyKey.deleteOne({ scope }).finally(() => originalJson(body)),
      );
      return res;
    };
    next();
  };
}

export function notFoundHandler(req: Request): never {
  throw new AppError(ErrorCode.NOT_FOUND, `No route for ${req.method} ${req.path}`);
}

/** Maps every error to the PRD envelope {code, message, details, requestId}. */
export function errorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let status = 500;
    let body: Omit<ErrorEnvelope, 'requestId'>;
    if (err instanceof AppError) {
      status = err.status;
      body = { code: err.code, message: err.message, details: err.details };
    } else if (err instanceof ZodError) {
      status = 400;
      body = {
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Request validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    } else if (err instanceof InvalidTransitionError) {
      status = 422;
      body = { code: ErrorCode.INVALID_TRANSITION, message: err.message, details: { from: err.from, to: err.to } };
    } else if (err instanceof GraphValidationError) {
      status = 400;
      body = { code: ErrorCode.VALIDATION_ERROR, message: err.message, details: err.issues };
    } else if ((err as { code?: number }).code === 11000) {
      status = 409;
      body = { code: ErrorCode.CONFLICT, message: 'A record with the same unique key already exists' };
    } else if ((err as { type?: string }).type === 'entity.too.large') {
      status = 400;
      body = { code: ErrorCode.LIMIT_EXCEEDED, message: 'Request body is too large' };
    } else if ((err as { type?: string }).type === 'entity.parse.failed') {
      status = 400;
      body = { code: ErrorCode.VALIDATION_ERROR, message: 'Malformed JSON body' };
    } else {
      body = { code: ErrorCode.INTERNAL, message: 'Internal server error' };
    }
    if (status >= 500) logger.error({ err, requestId: req.requestId }, 'request failed');
    res.status(status).json({ ...body, requestId: req.requestId });
  };
}
