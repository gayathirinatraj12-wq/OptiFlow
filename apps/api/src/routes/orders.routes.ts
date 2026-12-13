import {
  cancelOrderSchema,
  createOrderSchema,
  importOrdersSchema,
  inventoryAdjustmentSchema,
  listInventoryQuerySchema,
  listOrdersQuerySchema,
  reserveOrderSchema,
  updateOrderSchema,
  versionBodySchema,
} from '@optiflow/contracts';
import { Router } from 'express';
import { actorOf } from '../http/context.js';
import { idempotent, parseQuery, requireRole, validateBody } from '../http/middleware.js';
import type { Services } from '../services/container.js';
import { serialize } from '../services/common.js';

export function ordersRoutes(services: Services): Router {
  const router = Router();
  const { orders, inventory } = services;
  const writers = requireRole('ADMIN', 'DISPATCHER');
  const stockRoles = requireRole('ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR');
  const readers = requireRole('ADMIN', 'DISPATCHER', 'WAREHOUSE_OPERATOR', 'ANALYST');

  router.post('/orders', writers, validateBody(createOrderSchema), async (req, res) => {
    const { order, created } = await orders.create(actorOf(req), req.body);
    res.status(created ? 201 : 200).json(order);
  });
  router.post('/orders/import', writers, validateBody(importOrdersSchema), async (req, res) => {
    res.json(await orders.importRows(actorOf(req), req.body.rows));
  });
  router.get('/orders', readers, async (req, res) => {
    res.json(await orders.list(actorOf(req), parseQuery(req, listOrdersQuerySchema)));
  });
  router.get('/orders/:id', readers, async (req, res) => {
    res.json(await orders.get(actorOf(req), req.params.id as string));
  });
  router.patch('/orders/:id', writers, validateBody(updateOrderSchema), async (req, res) => {
    res.json(await orders.update(actorOf(req), req.params.id as string, req.body));
  });
  router.post('/orders/:id/submit', writers, validateBody(versionBodySchema), async (req, res) => {
    res.json(await orders.submit(actorOf(req), req.params.id as string, req.body.version));
  });
  router.post('/orders/:id/reserve', stockRoles, idempotent(), validateBody(reserveOrderSchema), async (req, res) => {
    const r = await inventory.reserveOrder(actorOf(req), req.params.id as string, req.body);
    res.json({ order: serialize(r.order), reservation: serialize(r.reservation), warehouse: r.warehouse });
  });
  router.post('/orders/:id/cancel', writers, idempotent(), validateBody(cancelOrderSchema), async (req, res) => {
    const order = await inventory.cancelOrderTx(actorOf(req), req.params.id as string, req.body.version, req.body.reason);
    res.json(serialize(order));
  });

  router.get('/inventory', readers, async (req, res) => {
    res.json(await inventory.list(actorOf(req), parseQuery(req, listInventoryQuerySchema)));
  });
  router.post(
    '/inventory/adjustments',
    requireRole('ADMIN', 'WAREHOUSE_OPERATOR'),
    idempotent(),
    validateBody(inventoryAdjustmentSchema),
    async (req, res) => {
      res.status(201).json(await inventory.adjust(actorOf(req), req.body));
    },
  );

  return router;
}
