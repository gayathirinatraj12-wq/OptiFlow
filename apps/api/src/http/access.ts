import jwt from 'jsonwebtoken';
import { ErrorCode, type Role } from '@optiflow/contracts';
import { Tenant, User } from '../db/models.js';
import { AppError } from '../errors.js';
import { isObjectId } from '../services/common.js';

/** Tokens identify the caller; the database remains authoritative for access. */
export async function authorizeAccess(token: string, secret: string) {
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (!isObjectId(claims.sub) || !isObjectId(claims.tid) || typeof claims.exp !== 'number')
      throw new Error('Invalid claims');
  } catch {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid or expired token');
  }
  const [user, tenant] = await Promise.all([
    User.findOne({ _id: claims.sub, tenantId: claims.tid, active: true }).lean(),
    Tenant.exists({ _id: claims.tid }),
  ]);
  // Reject stale role claims: a refresh issues a token with the current role.
  if (!user || !tenant || user.role !== claims.role) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Access changed; log in again');
  }
  return {
    userId: String(user._id),
    tenantId: String(user.tenantId),
    role: user.role as Role,
    expiresAt: claims.exp * 1000,
  };
}
