import type { Config } from '../config.js';
import { AuditEvent } from '../db/models.js';
import type { Actor } from '../http/context.js';
import type { JobQueue } from '../queue.js';
import { AnalyticsService } from './analytics.service.js';
import { AuthService } from './auth.service.js';
import { BenchmarksService } from './benchmarks.service.js';
import { oid, paginate } from './common.js';
import { GraphService } from './graph.service.js';
import { InventoryService } from './inventory.service.js';
import { MasterDataService } from './master-data.service.js';
import { OrdersService } from './orders.service.js';
import { PlanningService } from './planning.service.js';
import { TripsService } from './trips.service.js';

/** Plain dependency container; services are stateless apart from bounded caches. */
export interface Services {
  config: Config;
  auth: AuthService;
  graphs: GraphService;
  masterData: MasterDataService;
  orders: OrdersService;
  inventory: InventoryService;
  planning: PlanningService;
  trips: TripsService;
  analytics: AnalyticsService;
  benchmarks: BenchmarksService;
  queue: () => JobQueue;
  setQueue: (q: JobQueue) => void;
  audit: (actor: Actor, page: { limit: number; cursor?: string }) => ReturnType<typeof paginate>;
}

export function createServices(config: Config, initialQueue?: JobQueue): Services {
  let queue: JobQueue | undefined = initialQueue;
  const getQueue = () => {
    if (!queue) throw new Error('No job queue configured');
    return queue;
  };
  const graphs = new GraphService(config);
  const inventory = new InventoryService(config, graphs);
  return {
    config,
    auth: new AuthService(config),
    graphs,
    masterData: new MasterDataService(),
    orders: new OrdersService(graphs),
    inventory,
    planning: new PlanningService(config, graphs, inventory, getQueue),
    trips: new TripsService(graphs),
    analytics: new AnalyticsService(),
    benchmarks: new BenchmarksService(getQueue, config.MAX_ACTIVE_JOBS_PER_TENANT),
    queue: getQueue,
    setQueue: (q) => {
      queue = q;
    },
    audit: (actor, page) => paginate(AuditEvent as never, { tenantId: oid(actor.tenantId) }, page),
  };
}
