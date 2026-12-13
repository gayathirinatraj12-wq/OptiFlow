import { describe, expect, it } from 'vitest';
import { fakeFetch, session } from '../test/utils';
import { ApiClient, ApiError } from './client';

describe('ApiClient', () => {
  it('maps the error envelope onto ApiError', async () => {
    const { impl } = fakeFetch(() => ({
      status: 409,
      body: { code: 'STALE_VERSION', message: 'Order was modified', requestId: 'req-123' },
    }));
    const client = new ApiClient('http://api.test', impl);
    const err = await client.get('/orders/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe('STALE_VERSION');
    expect((err as ApiError).envelope.requestId).toBe('req-123');
  });

  it('refreshes once on 401 with the CSRF header, then retries with the new token', async () => {
    let authorised = false;
    const { impl, calls } = fakeFetch((url, init) => {
      if (url.endsWith('/auth/login')) return { status: 200, body: session('DISPATCHER') };
      if (url.endsWith('/auth/refresh')) {
        authorised = true;
        return { status: 200, body: session('DISPATCHER', { accessToken: 'token-2' }) };
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return authorised && auth === 'Bearer token-2' ? { status: 200, body: { ok: true } } : { status: 401, body: {} };
    });
    const client = new ApiClient('http://api.test', impl);
    await client.login('demo', 'a@b.test', 'pw');
    await expect(client.get('/orders')).resolves.toEqual({ ok: true });
    const refresh = calls.find((c) => c.url.endsWith('/auth/refresh'))!;
    expect((refresh.init.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');
    expect(refresh.init.credentials).toBe('include');
  });

  it('gives up after one failed refresh and clears the session', async () => {
    const { impl } = fakeFetch((url) =>
      url.endsWith('/auth/login') ? { status: 200, body: session('ADMIN') } : { status: 401, body: { code: 'UNAUTHENTICATED' } },
    );
    const client = new ApiClient('http://api.test', impl);
    await client.login('demo', 'a@b.test', 'pw');
    await expect(client.get('/orders')).rejects.toMatchObject({ status: 401 });
    expect(client.current).toBeNull();
  });

  it('sends Idempotency-Key on mutations when given', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: {} }));
    const client = new ApiClient('http://api.test', impl);
    await client.post('/plans/1/dispatch', {}, { idempotencyKey: 'key-12345678' });
    expect((calls[0]!.init.headers as Record<string, string>)['idempotency-key']).toBe('key-12345678');
  });
});
