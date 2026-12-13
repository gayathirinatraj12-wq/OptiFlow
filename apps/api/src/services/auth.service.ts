import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ErrorCode, type AuthUser, type CreateUserRequest, type LoginRequest } from '@optiflow/contracts';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Config } from '../config.js';
import { RefreshToken, Tenant, User } from '../db/models.js';
import { AppError } from '../errors.js';
import type { Actor } from '../http/context.js';
import { oid, recordAudit, serialize } from './common.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');


export interface IssuedTokens {
  accessToken: string;
  expiresInSec: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  csrfToken: string;
  user: AuthUser;
}

export class AuthService {
  /**
   * Comparison target for unknown users. Same cost as real hashes, so unknown tenants/emails
   * take as long as wrong passwords and response timing does not reveal valid accounts.
   */
  private readonly dummyHash: string;

  constructor(private readonly config: Config) {
    this.dummyHash = bcrypt.hashSync('optiflow-timing-equaliser', config.BCRYPT_COST);
  }

  hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.config.BCRYPT_COST);
  }

  private signAccess(user: AuthUser): string {
    return jwt.sign({ tid: user.tenantId, role: user.role }, this.config.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: this.config.ACCESS_TOKEN_TTL_SEC,
    });
  }

  private async issue(user: AuthUser, familyId: string): Promise<IssuedTokens> {
    const refreshToken = randomBytes(48).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_SEC * 1000);
    await RefreshToken.create({
      tenantId: oid(user.tenantId),
      userId: oid(user.id),
      tokenHash: sha256(refreshToken),
      familyId,
      expiresAt: refreshExpiresAt,
    });
    return {
      accessToken: this.signAccess(user),
      expiresInSec: this.config.ACCESS_TOKEN_TTL_SEC,
      refreshToken,
      refreshExpiresAt,
      csrfToken: randomBytes(24).toString('base64url'),
      user,
    };
  }

  async login(req: LoginRequest): Promise<IssuedTokens> {
    const invalid = new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid tenant, email or password');
    const tenant = await Tenant.findOne({ slug: req.tenant }).lean();
    const user = tenant
      ? await User.findOne({ tenantId: tenant._id, email: req.email }).lean()
      : null;
    const ok = await bcrypt.compare(req.password, user?.passwordHash ?? this.dummyHash);
    if (!tenant || !user || !ok || !user.active) throw invalid;
    const authUser: AuthUser = {
      id: String(user._id),
      tenantId: String(tenant._id),
      email: user.email,
      name: user.name,
      role: user.role,
    };
    return this.issue(authUser, randomUUID());
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token is treated as theft:
   * the whole token family is revoked and the caller must log in again.
   */
  async refresh(refreshToken: string): Promise<IssuedTokens> {
    const unauthorized = new AppError(ErrorCode.UNAUTHENTICATED, 'Session expired; log in again');
    const record = await RefreshToken.findOne({ tokenHash: sha256(refreshToken) });
    if (!record || record.expiresAt.getTime() <= Date.now()) throw unauthorized;
    if (record.revokedAt) {
      await RefreshToken.updateMany(
        { familyId: record.familyId, revokedAt: null },
        { revokedAt: new Date() },
      );
      throw unauthorized;
    }
    // Conditional revoke: of two concurrent refreshes with the same token, only one wins.
    const claimed = await RefreshToken.updateOne(
      { _id: record._id, revokedAt: null },
      { revokedAt: new Date() },
    );
    if (claimed.modifiedCount !== 1) throw unauthorized;
    const user = await User.findOne({ _id: record.userId, tenantId: record.tenantId }).lean();
    if (!user?.active) throw unauthorized;
    return this.issue(
      {
        id: String(user._id),
        tenantId: String(user.tenantId),
        email: user.email,
        name: user.name,
        role: user.role,
      },
      record.familyId,
    );
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const record = await RefreshToken.findOne({ tokenHash: sha256(refreshToken) }).lean();
    if (record) {
      await RefreshToken.updateMany({ familyId: record.familyId, revokedAt: null }, { revokedAt: new Date() });
    }
  }

  async createUser(actor: Actor, input: CreateUserRequest) {
    const doc = await User.create({
      tenantId: oid(actor.tenantId),
      email: input.email,
      name: input.name,
      role: input.role,
      active: input.active,
      passwordHash: await this.hashPassword(input.password),
    });
    await recordAudit(null, actor, 'user.created', 'user', doc._id, { role: input.role });
    return serialize(doc.toObject());
  }

  /** Creates a tenant with its first admin (bootstrap / seeding only; not exposed over HTTP). */
  async bootstrapTenant(slug: string, name: string, admin: { email: string; name: string; password: string }) {
    const tenant = await Tenant.create({ slug, name });
    const user = await User.create({
      tenantId: tenant._id,
      email: admin.email.toLowerCase(),
      name: admin.name,
      role: 'ADMIN',
      passwordHash: await this.hashPassword(admin.password),
    });
    return { tenantId: String(tenant._id), adminId: String(user._id) };
  }
}
