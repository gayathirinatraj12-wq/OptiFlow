import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createHarness, TEST_PASSWORD, type Harness } from '../test/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ config: { LOGIN_RATE_LIMIT: '5' } });
});
afterAll(async () => h?.close());

function cookies(res: request.Response): Record<string, string> {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const out: Record<string, string> = {};
  for (const c of raw ?? []) {
    const [pair] = c.split(';');
    const [k, v] = pair!.split('=');
    out[k!] = v!;
  }
  return out;
}

describe('auth (PRD §11)', () => {
  it('rejects bad credentials with the error envelope and no user enumeration', async () => {
    const res = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ tenant: h.tenantSlug, email: 'nobody@example.test', password: 'x' })
      .expect(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED', message: 'Invalid tenant, email or password' });
    expect(res.body.requestId).toBeTruthy();
  });

  it('requires a token for API routes and rejects tampered tokens', async () => {
    await request(h.app).get('/api/v1/orders').expect(401);
    await request(h.app).get('/api/v1/orders').set(auth(`${h.adminToken}x`)).expect(401);
  });

  it('sets HttpOnly refresh and CSRF cookies; rotates refresh tokens; detects reuse', async () => {
    const login = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ tenant: h.tenantSlug, email: 'admin@example.test', password: TEST_PASSWORD })
      .expect(200);
    const raw = (login.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(raw).toMatch(/of_refresh=[^;]+;.*HttpOnly/);
    expect(raw).toMatch(/SameSite=Strict/);
    const c1 = cookies(login);

    // Missing CSRF header → 403.
    await request(h.app).post('/api/v1/auth/refresh').set('Cookie', `of_refresh=${c1.of_refresh}; of_csrf=${c1.of_csrf}`).expect(403);

    const r1 = await request(h.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `of_refresh=${c1.of_refresh}; of_csrf=${c1.of_csrf}`)
      .set('x-csrf-token', c1.of_csrf!)
      .expect(200);
    const c2 = cookies(r1);
    expect(c2.of_refresh).not.toBe(c1.of_refresh);
    await request(h.app).get('/api/v1/me').set(auth(r1.body.accessToken)).expect(200);

    // Re-presenting the rotated token revokes the family: even the new token stops working.
    await request(h.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `of_refresh=${c1.of_refresh}; of_csrf=${c1.of_csrf}`)
      .set('x-csrf-token', c1.of_csrf!)
      .expect(401);
    await request(h.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `of_refresh=${c2.of_refresh}; of_csrf=${c2.of_csrf}`)
      .set('x-csrf-token', c2.of_csrf!)
      .expect(401);
  });

  it('rate-limits repeated login attempts with 429', async () => {
    const attempt = () =>
      request(h.app).post('/api/v1/auth/login').send({ tenant: h.tenantSlug, email: 'brute@example.test', password: 'nope' });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses[6]).toBe(429);
  });

  it('cannot evade the per-account limit by spoofing X-Forwarded-For', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await request(h.app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', `10.0.0.${i}`)
        .send({ tenant: h.tenantSlug, email: 'spoof@example.test', password: 'nope' });
      statuses.push(res.status);
    }
    expect(statuses[6]).toBe(429);
  });

  it('rejects oversized login bodies before they reach the limiter', async () => {
    const res = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ tenant: h.tenantSlug, email: `${'a'.repeat(400_000)}@x.test`, password: 'x' })
      .expect(400);
    expect(res.body.code).toBe('LIMIT_EXCEEDED');
  });

  it('enforces roles on admin endpoints', async () => {
    const { token } = await h.userToken('ANALYST');
    const res = await request(h.app)
      .post('/api/v1/products')
      .set(auth(token))
      .send({ sku: 'X', name: 'X', weightG: 1, volumeCm3: 1 })
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('serves health and readiness probes', async () => {
    await request(h.app).get('/healthz').expect(200);
    await request(h.app).get('/readyz').expect(200);
  });
});
