import type { Role } from '@optiflow/contracts';
import type { Request } from 'express';
import { AppError } from '../errors.js';
import { ErrorCode } from '@optiflow/contracts';

export interface AuthContext {
  userId: string;
  tenantId: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
    }
  }
}

/** Returns the authenticated context or throws 401; route handlers never trust body tenant ids. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Authentication required');
  return req.auth;
}

/** Context passed to services: who is acting, for which tenant, under which request. */
export interface Actor {
  tenantId: string;
  userId: string | null;
  role: Role | 'SYSTEM';
  requestId?: string;
}

export function actorOf(req: Request): Actor {
  const a = authOf(req);
  return { tenantId: a.tenantId, userId: a.userId, role: a.role, requestId: req.requestId };
}

export const systemActor = (tenantId: string): Actor => ({ tenantId, userId: null, role: 'SYSTEM' });
