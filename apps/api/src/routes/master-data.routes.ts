import {
  createUserSchema,
  paginationQuerySchema,
  productInputSchema,
  productUpdateSchema,
  updateUserSchema,
  vehicleInputSchema,
  vehicleUpdateSchema,
  warehouseInputSchema,
  warehouseUpdateSchema,
} from '@optiflow/contracts';
import { Router } from 'express';
import { actorOf, authOf } from '../http/context.js';
import { parseQuery, requireRole, validateBody } from '../http/middleware.js';
import type { Services } from '../services/container.js';

/** Master data: admins manage; operational roles may read what their work needs. */
export function masterDataRoutes(services: Services): Router {
  const router = Router();
  const md = services.masterData;
  const admin = requireRole('ADMIN');
  const readers = requireRole('ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR', 'ANALYST');

  router.get('/warehouses', readers, async (req, res) => {
    res.json(await md.listWarehouses(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.post('/warehouses', admin, validateBody(warehouseInputSchema), async (req, res) => {
    res.status(201).json(await md.createWarehouse(actorOf(req), req.body));
  });
  router.patch('/warehouses/:id', admin, validateBody(warehouseUpdateSchema), async (req, res) => {
    res.json(await md.updateWarehouse(actorOf(req), req.params.id as string, req.body));
  });

  router.get('/products', readers, async (req, res) => {
    res.json(await md.listProducts(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.post('/products', admin, validateBody(productInputSchema), async (req, res) => {
    res.status(201).json(await md.createProduct(actorOf(req), req.body));
  });
  router.patch('/products/:id', admin, validateBody(productUpdateSchema), async (req, res) => {
    res.json(await md.updateProduct(actorOf(req), req.params.id as string, req.body));
  });

  router.get('/vehicles', requireRole('ADMIN', 'DISPATCHER', 'ANALYST'), async (req, res) => {
    res.json(await md.listVehicles(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.post('/vehicles', admin, validateBody(vehicleInputSchema), async (req, res) => {
    res.status(201).json(await md.createVehicle(actorOf(req), req.body));
  });
  router.patch('/vehicles/:id', requireRole('ADMIN', 'DISPATCHER'), validateBody(vehicleUpdateSchema), async (req, res) => {
    res.json(await md.updateVehicle(actorOf(req), req.params.id as string, req.body));
  });

  router.get('/users', admin, async (req, res) => {
    res.json(await md.listUsers(actorOf(req), parseQuery(req, paginationQuerySchema)));
  });
  router.post('/users', admin, validateBody(createUserSchema), async (req, res) => {
    res.status(201).json(await services.auth.createUser(actorOf(req), req.body));
  });
  router.patch('/users/:id', admin, validateBody(updateUserSchema), async (req, res) => {
    res.json(await md.updateUser(actorOf(req), req.params.id as string, req.body));
  });

  router.get('/me', (req, res) => {
    res.json(authOf(req));
  });

  return router;
}
