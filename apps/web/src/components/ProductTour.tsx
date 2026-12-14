import type { Role } from '@optiflow/contracts';
import { driver, type Driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { appRoutes } from '../routes';
import { Icon } from './Icon';

interface TourStep {
  path: string;
  title: string;
  text: string;
  tip: string;
  roles: Role[];
}

const staff: Role[] = ['ADMIN', 'DISPATCHER', 'ANALYST'];
const dispatchers: Role[] = ['ADMIN', 'DISPATCHER'];
const fleetRoles: Role[] = ['ADMIN', 'DISPATCHER', 'ANALYST'];
const admin: Role[] = ['ADMIN'];
const steps: TourStep[] = [
  {
    path: '/',
    title: 'Overview',
    text: 'See order totals, delivery progress, fleet use, and warehouse stock in one place.',
    tip: 'Use this page for a quick picture of the operation.',
    roles: staff,
  },
  {
    path: '/orders',
    title: 'Orders',
    text: 'Review orders, filter by status or reference, and open a row for details. Dispatchers can import a CSV from an order system.',
    tip: 'Use Orders to track work from intake through delivery.',
    roles: [...staff, 'WAREHOUSE_OPERATOR'],
  },
  {
    path: '/inventory',
    title: 'Inventory',
    text: 'Check stock across warehouses. On hand is the total, reserved is held for orders, and available is ready to promise.',
    tip: 'Filter by warehouse or SKU to find stock quickly.',
    roles: [...staff, 'WAREHOUSE_OPERATOR'],
  },
  {
    path: '/fleet',
    title: 'Fleet',
    text: 'Review vehicles, capacities, driver assignments, and availability used by the planner.',
    tip: 'Keep vehicle and driver details up to date before planning.',
    roles: fleetRoles,
  },
  {
    path: '/graph',
    title: 'Road graph',
    text: 'Inspect the road network and calculate routes between its node IDs.',
    tip: 'This demo network uses synthetic nodes; city names are not route locations.',
    roles: fleetRoles,
  },
  {
    path: '/planning',
    title: 'Planning',
    text: 'Choose a delivery date and generate a plan from eligible orders and vehicles. Review routes and unserved orders before approval.',
    tip: 'Generating saves a plan. It does not dispatch vehicles.',
    roles: dispatchers,
  },
  {
    path: '/planning',
    title: 'Planning',
    text: 'Review saved plans and compare the planned routes and any orders the planner could not serve.',
    tip: 'Plan creation and approval are available to dispatchers and administrators.',
    roles: ['ANALYST'],
  },
  {
    path: '/dispatch',
    title: 'Dispatch',
    text: 'Monitor approved plans, active trips, and delivery progress on the map or in the table.',
    tip: 'Simulate replays a demo trip and changes its order statuses.',
    roles: dispatchers,
  },
  {
    path: '/benchmarks',
    title: 'Benchmark lab',
    text: 'Compare planning algorithms and review their results against the same planning inputs.',
    tip: 'Use this page to explain how route quality is evaluated.',
    roles: staff,
  },
  {
    path: '/audit',
    title: 'Audit',
    text: 'Review recorded changes and actions in the workspace.',
    tip: 'Use the audit history when you need to trace an operation.',
    roles: admin,
  },
  {
    path: '/settings',
    title: 'Settings',
    text: 'View and manage workspace configuration available to administrators.',
    tip: 'Changes here can affect how the workspace operates.',
    roles: admin,
  },
  {
    path: '/my-trips',
    title: 'My trips',
    text: 'View the trips assigned to your driver account, then acknowledge, start, and update each stop.',
    tip: 'If no trips appear, a dispatcher needs to assign and dispatch one.',
    roles: ['DRIVER'],
  },
];

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Tour progress is optional when storage is unavailable. */
  }
}

function firstStep(key: string, total: number): number | null {
  const saved = read(key);
  if (saved === 'done') return null;
  const match = saved?.match(/^step:(\d+)$/);
  const index = match ? Number(match[1]) : 0;
  return Math.min(Math.max(index, 0), Math.max(total - 1, 0));
}

export function ProductTour() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const location = useLocation();
  const key = `optiflow:tour:v4:${user?.tenantId}:${user?.id}:${user?.role}`;
  const role = user?.role;
  const available = useMemo(
    () => steps.filter((step) => role && step.roles.includes(role)),
    [role],
  );
  const [restart, setRestart] = useState(0);
  const driverRef = useRef<Driver | null>(null);
  const pathname = useRef(location.pathname);
  pathname.current = location.pathname;

  useEffect(() => {
    const index = firstStep(key, available.length);
    if (!user?.role || index === null || !available.length) return;
    let disposed = false;
    let moving = false;
    let request = 0;

    const driverSteps: DriveStep[] = available.map((step) => ({
      element: `[data-tour="${step.path}"]`,
      waitForElement: 8_000,
      disableActiveInteraction: true,
      popover: {
        title: step.title,
        description: `${step.text}<div class="opti-tour-tip"><strong>What to do</strong>${step.tip}</div>`,
        side: 'right',
        align: 'start',
      },
    }));

    const goToStep = async (nextIndex: number, instance: Driver) => {
      const target = available[nextIndex];
      if (!target || moving) return;
      moving = true;
      const token = ++request;
      instance.updatePopover({ disableButtons: ['next', 'previous'], nextBtnText: 'Preparing…' });
      try {
        await appRoutes.find((route) => route.path === target.path)?.preload();
        if (disposed || token !== request) return;
        write(key, `step:${nextIndex}`);
        if (pathname.current !== target.path) navigateRef.current(target.path);
        instance.moveTo(nextIndex);
      } catch {
        if (!disposed)
          instance.updatePopover({
            description: 'This page could not load. Please close the tour and retry.',
            disableButtons: [],
          });
      } finally {
        moving = false;
        if (!disposed)
          instance.updatePopover({
            disableButtons: [],
            nextBtnText: nextIndex === available.length - 1 ? 'Finish' : 'Next',
          });
      }
    };

    const finish = (instance: Driver) => {
      write(key, 'done');
      request++;
      instance.destroy();
    };

    const instance = driver({
      steps: driverSteps,
      animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      duration: 200,
      smoothScroll: false,
      scrollIntoView: { block: 'nearest' },
      overlayColor: '#1c2328',
      overlayOpacity: 0.52,
      stagePadding: 10,
      stageRadius: 12,
      allowClose: true,
      allowScroll: true,
      allowPageInteraction: false,
      disableActiveInteraction: true,
      overlayClickBehavior: 'none',
      focus: 'popover',
      showButtons: ['previous', 'next', 'close'],
      showProgress: true,
      progressText: 'Step {{current}} of {{total}}',
      nextBtnText: 'Next',
      prevBtnText: 'Back',
      doneBtnText: 'Finish',
      closeBtnLabel: 'Skip tour',
      popoverClass: 'optiflow-driver-popover',
      onNextClick: (_element, _step, opts) => {
        const current = opts.index ?? index;
        if (current !== null && current < available.length - 1) goToStep(current + 1, opts.driver);
      },
      onPrevClick: (_element, _step, opts) => {
        const current = opts.index ?? index;
        if (current !== null && current > 0) goToStep(current - 1, opts.driver);
      },
      onDoneClick: (_element, _step, opts) => finish(opts.driver),
      onDestroyed: (_element, _step, opts) => {
        request++;
        if (disposed || opts.reason === 'api') return;
        write(key, 'done');
      },
    });

    driverRef.current = instance;
    void goToStep(index, instance);
    return () => {
      disposed = true;
      request++;
      if (driverRef.current === instance) driverRef.current = null;
      instance.destroy();
    };
  }, [available, key, restart, user?.role]);

  if (!user || available.length === 0) return null;

  return (
    <button
      className="tour-trigger"
      type="button"
      onClick={() => {
        write(key, 'step:0');
        setRestart((value) => value + 1);
      }}
    >
      <Icon name="help" size={17} />
      Quick tour
    </button>
  );
}
