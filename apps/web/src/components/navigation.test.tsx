import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import OrderDetailPage from '../pages/OrderDetailPage';
import OrdersPage from '../pages/OrdersPage';
import InventoryPage from '../pages/InventoryPage';
import { loggedInClient, type Handler } from '../test/utils';
import { ProductTour } from './ProductTour';
import { Layout } from './Layout';

vi.mock('../hooks/useRealtime', () => ({ useRealtime: () => false }));

const order = {
  id: 'a'.repeat(24),
  externalRef: 'REF-2',
  status: 'CANCELLED',
  items: [{ sku: 'BOX', quantity: 2 }],
  priority: 5,
  destination: { nodeId: 'n1' },
  window: { earliest: '2026-12-15T09:00:00Z', latest: '2026-12-15T17:00:00Z', hard: true },
  weightG: 1000,
  volumeCm3: 2000,
  warehouseId: null,
  attempt: 1,
  version: 0,
};
const handler: Handler = (url) => {
  if (url.includes(`/orders/${order.id}`)) return { status: 200, body: order };
  if (url.includes('/orders')) return { status: 200, body: { items: [order], nextCursor: null } };
  if (url.includes('/warehouses'))
    return {
      status: 200,
      body: {
        items: [
          { id: 'w1', name: 'North depot', nodeId: 'n1', hours: { startSec: 0, endSec: 86400 } },
        ],
        nextCursor: null,
      },
    };
  if (url.includes('/inventory'))
    return {
      status: 200,
      body: {
        items: [{ id: 'i1', warehouseId: 'w1', sku: 'BOX', onHand: 10, reserved: 2, available: 8 }],
        nextCursor: null,
      },
    };
  return { status: 404, body: {} };
};
function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 16,
    y: 100,
    top: 100,
    left: 16,
    right: 224,
    bottom: 140,
    width: 208,
    height: 40,
    toJSON: () => ({}),
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe('workspace navigation', () => {
  it('keeps the header free of a permanent Back button', async () => {
    const { client } = await loggedInClient('DISPATCHER', handler);
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <MemoryRouter initialEntries={['/inventory']}>
            <Layout>
              <p>Inventory page</p>
            </Layout>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Quick tour' })).toBeTruthy();
  });
  it('returns from a cancelled order to the same filtered order list', async () => {
    const { client, calls } = await loggedInClient('DISPATCHER', handler);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <MemoryRouter initialEntries={['/orders?status=CANCELLED&ref=REF-2']}>
            <Location />
            <Routes>
              <Route path="/orders" element={<OrdersPage />} />
              <Route path="/orders/:id" element={<OrderDetailPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('link', { name: /REF-2/ }));
    await screen.findByRole('heading', { name: 'Order REF-2' });
    fireEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
    await screen.findByRole('heading', { name: 'Orders' });
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('CANCELLED');
    expect((screen.getByLabelText('External reference') as HTMLInputElement).value).toBe('REF-2');
    expect(screen.getByTestId('location').textContent).toBe('/orders?status=CANCELLED&ref=REF-2');
    expect(
      calls.some(
        (call) => call.url.includes('status=CANCELLED') && call.url.includes('externalRef=REF-2'),
      ),
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/orders'));
  });

  it('filters inventory from its URL and provides a clear-filter action', async () => {
    const { client, calls } = await loggedInClient('DISPATCHER', handler);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <MemoryRouter initialEntries={['/inventory?warehouse=w1&sku=BOX']}>
            <Location />
            <InventoryPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    await screen.findByText('BOX');
    expect((screen.getByLabelText('Filter warehouse') as HTMLSelectElement).value).toBe('w1');
    expect((screen.getByLabelText('Filter SKU') as HTMLInputElement).value).toBe('BOX');
    expect(
      calls.some((call) => call.url.includes('warehouseId=w1') && call.url.includes('sku=BOX')),
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByTestId('location').textContent).toBe('/inventory');
  });

  it('shows a first-visit tour, navigates steps, remembers dismissal and can restart', async () => {
    const { client, calls } = await loggedInClient('DISPATCHER', handler);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <MemoryRouter>
            <Location />
            <nav>
              <a data-tour="/" href="#overview">
                Overview menu
              </a>
              <a data-tour="/orders" href="#orders">
                Orders menu
              </a>
            </nav>
            <ProductTour />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );
    const view = render(ui);
    await screen.findByText('Overview', { selector: '.driver-popover-title' });
    await waitFor(() => expect(document.querySelector('.driver-overlay') !== null).toBe(true));
    const overlay = document.querySelector('.driver-overlay');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/orders'));
    await screen.findByText('Orders', { selector: '.driver-popover-title' });
    expect(document.querySelector('.driver-overlay') === overlay).toBe(true);
    await waitFor(() => expect(
      document.querySelector('[data-tour="/orders"]')?.classList.contains('driver-active-element'),
    ).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }));
    view.unmount();
    render(ui);
    expect(document.querySelector('.driver-popover')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quick tour' }));
    await screen.findByText('Overview', { selector: '.driver-popover-title' });
    // Walking through the tour never creates, approves, dispatches or simulates data.
    expect(calls.every((call) => call.url.endsWith('/auth/login'))).toBe(true);
  });

  it('gives drivers a role-appropriate tour without staff pages', async () => {
    const { client } = await loggedInClient('DRIVER', handler);
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider client={client}>
          <MemoryRouter initialEntries={['/my-trips']}>
            <a data-tour="/my-trips" href="#trips">
              My trips menu
            </a>
            <ProductTour />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    await screen.findByText('My trips', { selector: '.driver-popover-title' });
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Finish' })).toBeTruthy();
  });
});
