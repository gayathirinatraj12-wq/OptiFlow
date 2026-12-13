import { createHash } from 'node:crypto';
import { ErrorCode, loginRequestSchema, type LoginResponse } from '@optiflow/contracts';
import { Router, type CookieOptions, type Response } from 'express';
import { AppError } from '../errors.js';
import { rateLimit, validateBody } from '../http/middleware.js';
import type { IssuedTokens } from '../services/auth.service.js';
import type { Services } from '../services/container.js';

export const REFRESH_COOKIE = 'of_refresh';
export const CSRF_COOKIE = 'of_csrf';

/**
 * Cookie-based refresh with CSRF protection: the refresh token sits in an HttpOnly,
 * SameSite=Strict cookie scoped to the auth path; a readable CSRF cookie must be echoed in
 * the `x-csrf-token` header (double-submit) for refresh and logout.
 */
export function authRoutes(services: Services): Router {
  const router = Router();
  const { config } = services;
  const base: CookieOptions = { secure: config.COOKIE_SECURE, sameSite: 'strict', path: '/api/v1/auth' };

  const send = (res: Response, tokens: IssuedTokens, status = 200) => {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...base, httpOnly: true, expires: tokens.refreshExpiresAt });
    res.cookie(CSRF_COOKIE, tokens.csrfToken, { ...base, path: '/', httpOnly: false, expires: tokens.refreshExpiresAt });
    const body: LoginResponse = {
      accessToken: tokens.accessToken,
      expiresInSec: tokens.expiresInSec,
      csrfToken: tokens.csrfToken,
      user: tokens.user,
    };
    res.status(status).json(body);
  };

  const checkCsrf = (cookie: unknown, header: string | undefined) => {
    if (typeof cookie !== 'string' || !header || cookie !== header) {
      throw new AppError(ErrorCode.FORBIDDEN, 'CSRF token missing or invalid');
    }
  };

  // Two limits: per client IP (stops password spraying across accounts) and per account
  // regardless of IP (stops distributed guessing on one account). Keys are built only from
  // validated, size-bounded fields and hashed, so they cannot be used to exhaust memory.
  const accountKey = (req: { body: { tenant: string; email: string } }) =>
    `login-acct:${createHash('sha256').update(`${req.body.tenant}\n${req.body.email}`).digest('hex')}`;
  router.post(
    '/login',
    rateLimit({
      limit: config.LOGIN_RATE_LIMIT * 5,
      windowSec: config.LOGIN_RATE_WINDOW_SEC,
      keyOf: (req) => `login-ip:${req.ip ?? 'unknown'}`,
    }),
    validateBody(loginRequestSchema),
    rateLimit({ limit: config.LOGIN_RATE_LIMIT, windowSec: config.LOGIN_RATE_WINDOW_SEC, keyOf: accountKey }),
    async (req, res) => send(res, await services.auth.login(req.body)),
  );

  router.post('/refresh', async (req, res) => {
    checkCsrf(req.cookies?.[CSRF_COOKIE], req.header('x-csrf-token'));
    const token = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string') throw new AppError(ErrorCode.UNAUTHENTICATED, 'No session');
    send(res, await services.auth.refresh(token));
  });

  router.post('/logout', async (req, res) => {
    checkCsrf(req.cookies?.[CSRF_COOKIE], req.header('x-csrf-token'));
    const token = req.cookies?.[REFRESH_COOKIE];
    await services.auth.logout(typeof token === 'string' ? token : undefined);
    res.clearCookie(REFRESH_COOKIE, base);
    res.clearCookie(CSRF_COOKIE, { ...base, path: '/' });
    res.status(204).end();
  });

  return router;
}
