import type { LoginResponse } from '@optiflow/contracts';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../api/client';
import { session } from '../test/utils';
import { AuthProvider, useAuth } from './AuthContext';

// Same shared key and cache lifetime used by the application. The auth boundary must
// isolate its consumers even while a request from the previous account is outstanding.
function PrivateData() {
  const { user, client } = useAuth();
  const query = useQuery({
    queryKey: ['trips'],
    queryFn: () => client.get<{ label: string }>('/trips'),
    enabled: !!user,
  });
  return <div>{user ? (query.data?.label ?? 'Loading') : 'Signed out'}</div>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('account cache isolation', () => {
  it.each(['tenant', 'staff-to-driver'] as const)(
    'does not display cached data after a %s switch',
    async (kind) => {
      let current: LoginResponse = session('ADMIN');
      const pending = deferred<Response>();
      const fetcher = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/login')) return Response.json(current);
        if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
        return current.user.role === 'ADMIN' &&
          current.user.tenantId === session('ADMIN').user.tenantId
          ? Response.json({ label: 'PRIVATE ACCOUNT A' })
          : pending.promise;
      }) as typeof fetch;
      const client = new ApiClient('http://api.test', fetcher);
      await client.login('a', 'a@test', 'password');
      const qc = new QueryClient({
        defaultOptions: { queries: { staleTime: 10_000, retry: false } },
      });
      const view = render(
        <QueryClientProvider client={qc}>
          <AuthProvider client={client}>
            <PrivateData />
          </AuthProvider>
        </QueryClientProvider>,
      );
      try {
        await screen.findByText('PRIVATE ACCOUNT A');
        await act(async () => {
          await client.logout();
        });
        current =
          kind === 'tenant'
            ? session('ADMIN', {
                user: { ...current.user, id: 'b'.repeat(24), tenantId: 'c'.repeat(24) },
              })
            : session('DRIVER', { user: { ...current.user, id: 'd'.repeat(24), role: 'DRIVER' } });
        await act(async () => {
          await client.login('b', 'b@test', 'password');
        });
        expect(screen.queryByText('PRIVATE ACCOUNT A')).toBeNull();
      } finally {
        pending.resolve(Response.json({ label: 'ACCOUNT B' }));
        view.unmount();
        await qc.cancelQueries();
        qc.clear();
      }
    },
  );

  it('does not publish a late response from the previous account after switching', async () => {
    let current = session('ADMIN');
    const oldResponse = deferred<Response>();
    const newResponse = deferred<Response>();
    let oldStarted = false;
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) return Response.json(current);
      if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
      if (current.user.role === 'ADMIN') {
        oldStarted = true;
        return oldResponse.promise;
      }
      return newResponse.promise;
    }) as typeof fetch;
    const client = new ApiClient('http://api.test', fetcher);
    await client.login('a', 'a@test', 'password');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <PrivateData />
        </AuthProvider>
      </QueryClientProvider>,
    );
    try {
      await waitFor(() => expect(oldStarted).toBe(true));
      await act(async () => {
        await client.logout();
      });
      current = session('DRIVER', {
        user: { ...current.user, id: 'd'.repeat(24), role: 'DRIVER' },
      });
      await act(async () => {
        await client.login('b', 'b@test', 'password');
      });
      await act(async () => {
        oldResponse.resolve(Response.json({ label: 'LATE PRIVATE ACCOUNT A' }));
      });
      // Let React Query deliver the completed response to its observers.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(screen.queryByText('LATE PRIVATE ACCOUNT A')).toBeNull();
    } finally {
      oldResponse.resolve(Response.json({ label: 'LATE PRIVATE ACCOUNT A' }));
      newResponse.resolve(Response.json({ label: 'ACCOUNT B' }));
      view.unmount();
      await qc.cancelQueries();
      qc.clear();
    }
  });
});
