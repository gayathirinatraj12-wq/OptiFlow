import type { Role } from '@optiflow/contracts';
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface AppRoute {
  path: string;
  label?: string;
  roles: readonly Role[];
  component: LazyExoticComponent<ComponentType>;
  preload: () => Promise<{ default: ComponentType }>;
}

function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  let module: ReturnType<typeof load> | undefined;
  const cachedLoad = () => (module ??= load());
  return { component: lazy(cachedLoad), preload: cachedLoad };
}

const STAFF: Role[] = ['ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR', 'ANALYST'];

/** Screens and the roles allowed to open them; navigation shows only permitted entries. */
export const appRoutes: AppRoute[] = [
  { path: '/', label: 'Overview', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/OverviewPage')) },
  { path: '/orders', label: 'Orders', roles: STAFF, ...lazyPage(() => import('./pages/OrdersPage')) },
  { path: '/orders/import', roles: ['ADMIN', 'DISPATCHER'], ...lazyPage(() => import('./pages/OrderImportPage')) },
  { path: '/orders/:id', roles: STAFF, ...lazyPage(() => import('./pages/OrderDetailPage')) },
  { path: '/inventory', label: 'Inventory', roles: STAFF, ...lazyPage(() => import('./pages/InventoryPage')) },
  { path: '/fleet', label: 'Fleet', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/FleetPage')) },
  { path: '/graph', label: 'Road graph', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/GraphPage')) },
  { path: '/planning', label: 'Planning', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/PlanningPage')) },
  { path: '/plans/:id', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/PlanDetailPage')) },
  { path: '/dispatch', label: 'Dispatch', roles: ['ADMIN', 'DISPATCHER'], ...lazyPage(() => import('./pages/DispatchBoardPage')) },
  { path: '/my-trips', label: 'My trips', roles: ['DRIVER'], ...lazyPage(() => import('./pages/DriverTripsPage')) },
  { path: '/benchmarks', label: 'Benchmark lab', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], ...lazyPage(() => import('./pages/BenchmarksPage')) },
  { path: '/audit', label: 'Audit', roles: ['ADMIN'], ...lazyPage(() => import('./pages/AuditPage')) },
  { path: '/settings', label: 'Settings', roles: ['ADMIN'], ...lazyPage(() => import('./pages/SettingsPage')) },
];

/** Where each role lands after login. */
export const homeFor = (role: Role) => (role === 'DRIVER' ? '/my-trips' : role === 'WAREHOUSE_OPERATOR' ? '/inventory' : '/');
