import type { LoginResponse, Role } from '@optiflow/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiClient } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';

export type Handler = (url: string, init: RequestInit) => { status: number; body?: unknown };

/** Fake fetch that routes by "METHOD path" and records every call. */
export function fakeFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const { status, body } = handler(url, init);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { impl, calls };
}

export function session(role: Role, overrides: Partial<LoginResponse> = {}): LoginResponse {
  return {
    accessToken: 'token-1',
    expiresInSec: 900,
    csrfToken: 'csrf-1',
    user: { id: 'u1'.padEnd(24, '0'), tenantId: 't1'.padEnd(24, '0'), email: 'u@example.test', name: 'Test User', role },
    ...overrides,
  };
}

/** API client already logged in as `role`, answering requests with `handler`. */
export async function loggedInClient(role: Role, handler: Handler) {
  const { impl, calls } = fakeFetch((url, init) =>
    url.endsWith('/auth/login') ? { status: 200, body: session(role) } : handler(url, init),
  );
  const client = new ApiClient('http://api.test', impl);
  await client.login('demo', 'u@example.test', 'pw');
  return { client, calls };
}

export function renderWithProviders(
  ui: ReactNode,
  { client, path = '/', route = '/' }: { client: ApiClient; path?: string; route?: string },
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthProvider client={client}>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path={path} element={ui} />
            <Route path="/login" element={<div>Login screen</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}
