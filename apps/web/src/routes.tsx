import type { Role } from '@optiflow/contracts';
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface AppRoute {
  path: string;
  label?: string;
  roles: readonly Role[];
  component: LazyExoticComponent<ComponentType>;
}

const STAFF: Role[] = ['ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR', 'ANALYST'];

/** Screens and the roles allowed to open them; navigation shows only permitted entries. */
export const appRoutes: AppRoute[] = [
  { path: '/', label: 'Overview', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/OverviewPage')) },
  { path: '/orders', label: 'Orders', roles: STAFF, component: lazy(() => import('./pages/OrdersPage')) },
  { path: '/orders/import', roles: ['ADMIN', 'DISPATCHER'], component: lazy(() => import('./pages/OrderImportPage')) },
  { path: '/orders/:id', roles: STAFF, component: lazy(() => import('./pages/OrderDetailPage')) },
  { path: '/inventory', label: 'Inventory', roles: STAFF, component: lazy(() => import('./pages/InventoryPage')) },
  { path: '/fleet', label: 'Fleet', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/FleetPage')) },
  { path: '/graph', label: 'Road graph', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/GraphPage')) },
  { path: '/planning', label: 'Planning', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/PlanningPage')) },
  { path: '/plans/:id', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/PlanDetailPage')) },
  { path: '/dispatch', label: 'Dispatch', roles: ['ADMIN', 'DISPATCHER'], component: lazy(() => import('./pages/DispatchBoardPage')) },
  { path: '/my-trips', label: 'My trips', roles: ['DRIVER'], component: lazy(() => import('./pages/DriverTripsPage')) },
  { path: '/benchmarks', label: 'Benchmark lab', roles: ['ADMIN', 'DISPATCHER', 'ANALYST'], component: lazy(() => import('./pages/BenchmarksPage')) },
  { path: '/audit', label: 'Audit', roles: ['ADMIN'], component: lazy(() => import('./pages/AuditPage')) },
  { path: '/settings', label: 'Settings', roles: ['ADMIN'], component: lazy(() => import('./pages/SettingsPage')) },
];

/** Where each role lands after login. */
export const homeFor = (role: Role) => (role === 'DRIVER' ? '/my-trips' : role === 'WAREHOUSE_OPERATOR' ? '/inventory' : '/');
