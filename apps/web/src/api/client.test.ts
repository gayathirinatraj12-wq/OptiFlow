import { describe, expect, it } from 'vitest';
import { fakeFetch, session } from '../test/utils';
import { ApiClient, ApiError } from './client';

describe('ApiClient', () => {
  it('aborts pending requests and rejects late data after logout', async () => {
    let complete!: (response: Response) => void;
    let signal: AbortSignal | null | undefined;
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/auth/login')) return Response.json(session('ADMIN'));
      if (String(input).endsWith('/auth/logout')) return new Response(null, { status: 204 });
      signal = init?.signal;
      return pending;
    }) as typeof fetch;
    const client = new ApiClient('http://api.test', fetcher);
    await client.login('demo', 'a@b.test', 'pw');
    const request = client.get('/orders');
    const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await client.logout();
    expect(signal?.aborted).toBe(true);
    complete(Response.json({ private: true }));
    await rejected;
  });

  it('does not restore an old session from a refresh that finishes after logout', async () => {
    let complete!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const fetcher = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/login')) return Response.json(session('ADMIN'));
      if (String(input).endsWith('/auth/logout')) return new Response(null, { status: 204 });
      return pending;
    }) as typeof fetch;
    const client = new ApiClient('http://api.test', fetcher);
    await client.login('demo', 'a@b.test', 'pw');
    const refresh = client.refresh();
    await client.logout();
    complete(Response.json(session('ADMIN')));
    expect(await refresh).toBe(false);
    expect(client.current).toBeNull();
  });
  it('shares one pending network request between concurrent refresh callers', async () => {
    let finish!: (response: Response) => void;
    let refreshCalls = 0;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetcher = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/login')) return Response.json(session('DISPATCHER'));
      refreshCalls++;
      return pending;
    }) as typeof fetch;
    const client = new ApiClient('http://api.test', fetcher);
    await client.login('demo', 'a@b.test', 'pw');
    const results = [client.refresh(), client.refresh(), client.refresh()];
    try {
      expect(refreshCalls).toBe(1);
    } finally {
      finish(Response.json(session('DISPATCHER')));
    }
    expect(await Promise.all(results)).toEqual([true, true, true]);
  });
  it('can refresh after an initial cookie-less refresh and deduplicates concurrent refreshes', async () => {
    document.cookie = 'of_csrf=; Max-Age=0; path=/';
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: session('DISPATCHER') }));
    const client = new ApiClient('http://api.test', impl);
    expect(await client.refresh()).toBe(false);
    await client.login('demo', 'a@b.test', 'pw');
    expect(await Promise.all([client.refresh(), client.refresh(), client.refresh()])).toEqual([
      true,
      true,
      true,
    ]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(await client.refresh()).toBe(true);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(2);
  });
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
      return authorised && auth === 'Bearer token-2'
        ? { status: 200, body: { ok: true } }
        : { status: 401, body: {} };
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
      url.endsWith('/auth/login')
        ? { status: 200, body: session('ADMIN') }
        : { status: 401, body: { code: 'UNAUTHENTICATED' } },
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
    expect((calls[0]!.init.headers as Record<string, string>)['idempotency-key']).toBe(
      'key-12345678',
    );
  });
});
