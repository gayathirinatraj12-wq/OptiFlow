import { z } from 'zod';
import { roleSchema } from '../roles.js';
import { objectIdSchema } from '../common.js';

export const tenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9-]+$/);

export const loginRequestSchema = z.object({
  tenant: tenantSlugSchema,
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: objectIdSchema,
  tenantId: objectIdSchema,
  email: z.string(),
  name: z.string(),
  role: roleSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

export interface LoginResponse {
  accessToken: string;
  expiresInSec: number;
  /** Echo of the CSRF token also set as a readable cookie; send it as `x-csrf-token` on refresh. */
  csrfToken: string;
  user: AuthUser;
}

/** Claims carried in the access token. */
export interface AccessTokenClaims {
  sub: string;
  tid: string;
  role: z.infer<typeof roleSchema>;
}

export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  // bcrypt ignores bytes beyond 72; reject longer passwords rather than silently truncating.
  .refine((p) => new TextEncoder().encode(p).length <= 72, 'Password must be at most 72 bytes');

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(120),
  role: roleSchema,
  password: passwordSchema,
  active: z.boolean().default(true),
});
export type CreateUserRequest = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  version: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(120).optional(),
  role: roleSchema.optional(),
  active: z.boolean().optional(),
});
