import type { Config } from '../config.js';
import { AuthService } from './auth.service.js';
import { GraphService } from './graph.service.js';
import { InventoryService } from './inventory.service.js';
import { MasterDataService } from './master-data.service.js';
import { OrdersService } from './orders.service.js';

/** Plain dependency container; services are stateless apart from bounded caches. */
export interface Services {
  config: Config;
  auth: AuthService;
  graphs: GraphService;
  masterData: MasterDataService;
  orders: OrdersService;
  inventory: InventoryService;
}

export function createServices(config: Config): Services {
  const graphs = new GraphService(config);
  return {
    config,
    auth: new AuthService(config),
    graphs,
    masterData: new MasterDataService(),
    orders: new OrdersService(graphs),
    inventory: new InventoryService(config, graphs),
  };
}
