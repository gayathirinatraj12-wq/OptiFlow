import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from '../api/client';
import { fakeFetch, loggedInClient, renderWithProviders } from '../test/utils';
import { RequireRole } from './RequireRole';
import { QueryState } from './states';

const query = <T,>(over: Partial<{ isPending: boolean; error: unknown; data: T }>) => ({
  isPending: false,
  error: null,
  data: undefined as T | undefined,
  refetch: () => undefined,
  ...over,
});

describe('QueryState (loading / empty / error / permission-denied)', () => {
  it('renders each state', () => {
    const { rerender } = render(<QueryState query={query({ isPending: true })}>{() => 'data'}</QueryState>);
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);

    rerender(
      <QueryState query={query({ data: [] as number[] })} isEmpty={(d) => d.length === 0}>
        {() => 'data'}
      </QueryState>,
    );
    expect(screen.getByText('Nothing here yet.')).toBeTruthy();

    rerender(
      <QueryState query={query({ error: new ApiError(500, { code: 'INTERNAL', message: 'Boom', requestId: 'r-1' }) })}>
        {() => 'data'}
      </QueryState>,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/Boom.*Code INTERNAL.*Request id r-1/);

    rerender(<QueryState query={query({ error: new ApiError(403, { code: 'FORBIDDEN', message: 'no' }) })}>{() => 'data'}</QueryState>);
    expect(screen.getByRole('alert').textContent).toMatch(/don’t have access/);

    rerender(<QueryState query={query({ data: [1] })}>{(d) => `rows ${d.length}`}</QueryState>);
    expect(screen.getByText('rows 1')).toBeTruthy();
  });
});

describe('RequireRole', () => {
  it('redirects anonymous users to the login screen', async () => {
    const { impl } = fakeFetch(() => ({ status: 401, body: {} }));
    renderWithProviders(
      <RequireRole roles={['ADMIN']}>
        <div>secret</div>
      </RequireRole>,
      { client: new ApiClient('http://api.test', impl) },
    );
    await waitFor(() => expect(screen.getByText('Login screen')).toBeTruthy());
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('shows permission denied for the wrong role and content for the right one', async () => {
    const { client: driver } = await loggedInClient('DRIVER', () => ({ status: 200, body: {} }));
    const { unmount } = renderWithProviders(
      <RequireRole roles={['ADMIN', 'DISPATCHER']}>
        <div>dispatch board</div>
      </RequireRole>,
      { client: driver },
    );
    expect(screen.getByRole('alert').textContent).toMatch(/don’t have access/);
    expect(screen.queryByText('dispatch board')).toBeNull();
    unmount();

    const { client: dispatcher } = await loggedInClient('DISPATCHER', () => ({ status: 200, body: {} }));
    renderWithProviders(
      <RequireRole roles={['ADMIN', 'DISPATCHER']}>
        <div>dispatch board</div>
      </RequireRole>,
      { client: dispatcher },
    );
    expect(screen.getByText('dispatch board')).toBeTruthy();
  });
});
