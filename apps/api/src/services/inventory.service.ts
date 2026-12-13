import { dijkstra } from '@optiflow/algorithms';
import {
  ErrorCode,
  type InventoryAdjustmentRequest,
  type InventoryRecord,
  type LedgerReason,
} from '@optiflow/contracts';
import type { ClientSession, Types } from 'mongoose';
import type { Config } from '../config.js';
import { inTransaction } from '../db/connection.js';
import { Inventory, Order, Product, Reservation, StockLedger, Warehouse } from '../db/models.js';
import { AppError, businessRule, invalidTransition, notFound, staleVersion } from '../errors.js';
import { systemActor, type Actor } from '../http/context.js';
import { enqueueEvent, oid, paginate, recordAudit, requireObjectId } from './common.js';
import type { GraphService } from './graph.service.js';

type Item = { sku: string; quantity: number };

export interface WarehouseCandidate {
  warehouseId: string;
  name: string;
  eligible: boolean;
  reason?: 'NO_STOCK' | 'CLOSED' | 'UNREACHABLE' | 'OUT_OF_REGION' | 'NO_GRAPH_NODE';
  travelSec?: number;
  distanceM?: number;
  rankCostMinor?: number;
}

const SECONDS_PER_DAY = 86_400;
const secondOfDay = (d: Date) => Math.floor(d.getTime() / 1000) % SECONDS_PER_DAY;

export function toInventoryRecord(doc: {
  _id: unknown;
  warehouseId: unknown;
  sku: string;
  onHand: number;
  reserved: number;
  version?: number | null;
}): InventoryRecord {
  return {
    id: String(doc._id),
    warehouseId: String(doc.warehouseId),
    sku: doc.sku,
    onHand: doc.onHand,
    reserved: doc.reserved,
    available: doc.onHand - doc.reserved,
    version: doc.version ?? 0,
  };
}

export class InventoryService {
  constructor(
    private readonly config: Config,
    private readonly graphs: GraphService,
  ) {}

  list(actor: Actor, query: { limit: number; cursor?: string; warehouseId?: string; sku?: string }) {
    return paginate(
      Inventory as never,
      {
        tenantId: oid(actor.tenantId),
        ...(query.warehouseId ? { warehouseId: oid(query.warehouseId) } : {}),
        ...(query.sku ? { sku: query.sku } : {}),
      },
      query,
    ).then((page) => ({ ...page, items: page.items.map((i) => toInventoryRecord({ ...i, _id: i.id } as never)) }));
  }

  /** Authorised ledger adjustment; stock can never drop below what is reserved. */
  async adjust(actor: Actor, input: InventoryAdjustmentRequest): Promise<InventoryRecord> {
    const tenantId = oid(actor.tenantId);
    const warehouseId = oid(input.warehouseId);
    if (!(await Warehouse.exists({ _id: warehouseId, tenantId }))) throw notFound('Warehouse');
    if (!(await Product.exists({ tenantId, sku: input.sku }))) throw notFound(`Product ${input.sku}`);
    return inTransaction(async (session) => {
      const key = { tenantId, warehouseId, sku: input.sku };
      const doc =
        input.delta > 0
          ? await Inventory.findOneAndUpdate(
              key,
              { $inc: { onHand: input.delta, version: 1 }, $setOnInsert: { reserved: 0 } },
              { upsert: true, new: true, session },
            ).lean()
          : await Inventory.findOneAndUpdate(
              { ...key, $expr: { $gte: [{ $add: ['$onHand', input.delta] }, '$reserved'] } },
              { $inc: { onHand: input.delta, version: 1 } },
              { new: true, session },
            ).lean();
      if (!doc) {
        throw new AppError(ErrorCode.INSUFFICIENT_STOCK, 'Adjustment would take stock below the reserved quantity');
      }
      await StockLedger.create(
        [
          {
            tenantId,
            inventoryId: doc._id,
            warehouseId,
            sku: input.sku,
            onHandDelta: input.delta,
            reason: input.reason,
            actorId: actor.userId ? oid(actor.userId) : null,
            note: input.note,
          },
        ],
        { session },
      );
      await recordAudit(session, actor, 'inventory.adjusted', 'inventory', doc._id, {
        sku: input.sku,
        delta: input.delta,
        reason: input.reason,
      });
      await enqueueEvent(session, actor.tenantId, 'inventory.changed', doc._id, doc.version ?? 0, {
        warehouseId: input.warehouseId,
        sku: input.sku,
      });
      return toInventoryRecord(doc);
    });
  }

  /**
   * FR-03 warehouse selection: filter by stock, operating hours and service region, then rank
   * by network travel cost plus handling cost. Road-network reachability is required: a
   * geographically close but unreachable warehouse is excluded (AC-03).
   */
  async rankWarehouses(
    actor: Actor,
    order: { items: Item[]; destination: { nodeId: string }; window: { latest: Date; earliest: Date } },
    onlyWarehouseId?: string,
  ): Promise<WarehouseCandidate[]> {
    const tenantId = oid(actor.tenantId);
    const warehouses = await Warehouse.find({
      tenantId,
      ...(onlyWarehouseId ? { _id: requireObjectId(onlyWarehouseId, 'warehouseId') } : {}),
    }).lean();
    if (onlyWarehouseId && warehouses.length === 0) throw notFound('Warehouse');
    const stock = await Inventory.find({
      tenantId,
      warehouseId: { $in: warehouses.map((w) => w._id) },
      sku: { $in: order.items.map((i) => i.sku) },
    }).lean();
    const available = new Map(stock.map((s) => [`${String(s.warehouseId)}:${s.sku}`, s.onHand - s.reserved]));
    const { graph } = await this.graphs.loadActive(actor.tenantId);
    const dest = graph.indexOf(order.destination.nodeId);
    const latestSod = secondOfDay(order.window.latest);
    // Windows spanning a day or crossing midnight UTC are not checked against opening hours.
    const multiDay =
      order.window.latest.getTime() - order.window.earliest.getTime() >= SECONDS_PER_DAY * 1000 ||
      latestSod < secondOfDay(order.window.earliest);

    const result: WarehouseCandidate[] = warehouses.map((w) => {
      const c: WarehouseCandidate = { warehouseId: String(w._id), name: w.name, eligible: false };
      if (!order.items.every((i) => (available.get(`${String(w._id)}:${i.sku}`) ?? 0) >= i.quantity)) {
        return { ...c, reason: 'NO_STOCK' };
      }
      // The warehouse must open before the delivery window closes on the delivery day.
      if (!multiDay && w.hours!.startSec! > latestSod) return { ...c, reason: 'CLOSED' };
      const src = graph.indexOf(w.nodeId);
      if (src === undefined || dest === undefined) return { ...c, reason: 'NO_GRAPH_NODE' };
      const path = dijkstra(graph, src, dest, { weight: 'time' });
      if (path.status === 'UNREACHABLE') return { ...c, reason: 'UNREACHABLE' };
      if (path.durationSec > w.serviceMaxTravelSec) {
        return { ...c, reason: 'OUT_OF_REGION', travelSec: path.durationSec, distanceM: path.distanceM };
      }
      return {
        ...c,
        eligible: true,
        travelSec: path.durationSec,
        distanceM: path.distanceM,
        rankCostMinor: Math.round((path.distanceM / 1000) * this.config.WAREHOUSE_COST_PER_KM_MINOR + (w.handlingCostMinor ?? 0)),
      };
    });
    return result.sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        (a.rankCostMinor ?? Infinity) - (b.rankCostMinor ?? Infinity) ||
        (a.travelSec ?? Infinity) - (b.travelSec ?? Infinity) ||
        a.warehouseId.localeCompare(b.warehouseId),
    );
  }

  /**
   * FR-02 atomic multi-SKU reservation. Every line is a conditional increment of `reserved`
   * guarded by `onHand − reserved ≥ qty`, inside one transaction; concurrent attempts on the
   * same stock conflict, are retried by the driver, and the loser then fails the guard (AC-01).
   */
  async reserveOrder(actor: Actor, orderId: string, opts: { warehouseId?: string; ttlSec?: number } = {}) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(orderId, 'order id');
    const order = await Order.findOne({ _id, tenantId }).lean();
    if (!order) throw notFound('Order');
    if (order.status !== 'PENDING') {
      throw invalidTransition(`Only PENDING orders can be reserved (order is ${order.status})`);
    }
    const items = order.items.map((i) => ({ sku: i.sku!, quantity: i.quantity! }));
    const candidates = await this.rankWarehouses(
      actor,
      { items, destination: { nodeId: order.destination!.nodeId }, window: order.window as { latest: Date; earliest: Date } },
      opts.warehouseId,
    );
    const eligible = candidates.filter((c) => c.eligible);
    if (eligible.length === 0) {
      const stockOnly = candidates.every((c) => c.reason === 'NO_STOCK');
      throw new AppError(
        stockOnly ? ErrorCode.INSUFFICIENT_STOCK : ErrorCode.BUSINESS_RULE,
        stockOnly ? 'No warehouse has enough stock' : 'No eligible warehouse for this order',
        { candidates },
      );
    }
    const ttl = opts.ttlSec ?? this.config.RESERVATION_TTL_SEC;
    let lastError: unknown;
    for (const candidate of eligible) {
      try {
        return await inTransaction((session) =>
          this.reserveAt(session, actor, _id, items, oid(candidate.warehouseId), ttl, candidate),
        );
      } catch (e) {
        // Stock was taken concurrently at this warehouse: fall through to the next best one.
        if (e instanceof AppError && e.code === ErrorCode.INSUFFICIENT_STOCK) {
          lastError = e;
          continue;
        }
        throw e;
      }
    }
    throw lastError;
  }

  private async reserveAt(
    session: ClientSession,
    actor: Actor,
    orderId: Types.ObjectId,
    items: Item[],
    warehouseId: Types.ObjectId,
    ttlSec: number,
    candidate: WarehouseCandidate,
  ) {
    const tenantId = oid(actor.tenantId);
    const order = await Order.findOne({ _id: orderId, tenantId }).session(session).lean();
    if (!order) throw notFound('Order');
    if (order.status !== 'PENDING') {
      throw invalidTransition(`Only PENDING orders can be reserved (order is ${order.status})`);
    }
    const ledger = [];
    for (const item of items) {
      const inv = await Inventory.findOneAndUpdate(
        {
          tenantId,
          warehouseId,
          sku: item.sku,
          $expr: { $gte: [{ $subtract: ['$onHand', '$reserved'] }, item.quantity] },
        },
        { $inc: { reserved: item.quantity, version: 1 } },
        { new: true, session },
      ).lean();
      if (!inv) {
        throw new AppError(ErrorCode.INSUFFICIENT_STOCK, `Insufficient stock for ${item.sku}`, { sku: item.sku });
      }
      ledger.push({
        tenantId,
        inventoryId: inv._id,
        warehouseId,
        sku: item.sku,
        reservedDelta: item.quantity,
        reason: 'RESERVE' satisfies LedgerReason,
        orderId,
        actorId: actor.userId ? oid(actor.userId) : null,
      });
      await enqueueEvent(session, actor.tenantId, 'inventory.changed', inv._id, inv.version ?? 0, {
        warehouseId: String(warehouseId),
        sku: item.sku,
      });
    }
    const [reservation] = await Reservation.create(
      [
        {
          tenantId,
          orderId,
          warehouseId,
          items,
          expiresAt: new Date(Date.now() + ttlSec * 1000),
          status: 'ACTIVE',
        },
      ],
      { session },
    );
    await StockLedger.create(ledger, { session, ordered: true });
    const updated = await Order.findOneAndUpdate(
      { _id: orderId, tenantId, version: order.version, status: 'PENDING' },
      {
        $set: { status: 'RESERVED', warehouseId, reservationId: reservation!._id },
        $inc: { version: 1 },
      },
      { new: true, session },
    ).lean();
    if (!updated) throw staleVersion('Order');
    await recordAudit(session, actor, 'order.reserved', 'order', orderId, {
      from: 'PENDING',
      to: 'RESERVED',
      warehouseId: String(warehouseId),
      reservationId: String(reservation!._id),
      rankCostMinor: candidate.rankCostMinor,
    });
    return { order: updated, reservation: reservation!.toObject(), warehouse: candidate };
  }

  /**
   * Releases an ACTIVE reservation exactly once (AC-04): the status flip is conditional, so a
   * second caller sees nothing to release and changes no stock.
   */
  async releaseReservation(
    session: ClientSession,
    actor: Actor,
    reservationId: Types.ObjectId,
    to: 'RELEASED' | 'EXPIRED',
    extraFilter: Record<string, unknown> = {},
  ): Promise<boolean> {
    const r = await Reservation.findOneAndUpdate(
      { _id: reservationId, tenantId: oid(actor.tenantId), status: 'ACTIVE', ...extraFilter },
      { $set: { status: to }, $inc: { version: 1 } },
      { new: true, session },
    ).lean();
    if (!r) return false;
    for (const item of r.items) {
      const inv = await Inventory.findOneAndUpdate(
        { tenantId: r.tenantId, warehouseId: r.warehouseId, sku: item.sku, reserved: { $gte: item.quantity } },
        { $inc: { reserved: -item.quantity!, version: 1 } },
        { new: true, session },
      ).lean();
      if (!inv) throw new AppError(ErrorCode.INTERNAL, `Reserved quantity underflow for ${item.sku}`);
      await StockLedger.create(
        [
          {
            tenantId: r.tenantId,
            inventoryId: inv._id,
            warehouseId: r.warehouseId,
            sku: item.sku,
            reservedDelta: -item.quantity!,
            reason: (to === 'EXPIRED' ? 'EXPIRE' : 'RELEASE') satisfies LedgerReason,
            orderId: r.orderId,
            actorId: actor.userId ? oid(actor.userId) : null,
          },
        ],
        { session },
      );
      await enqueueEvent(session, actor.tenantId, 'inventory.changed', inv._id, inv.version ?? 0, {
        warehouseId: String(r.warehouseId),
        sku: item.sku,
      });
    }
    return true;
  }

  /**
   * Consumes a reservation at dispatch (decided policy: stock is consumed at dispatch). Both
   * onHand and reserved drop. Guarded by the ACTIVE status, so repeating it never
   * double-decrements (AC-17).
   */
  async consumeReservation(session: ClientSession, actor: Actor, reservationId: Types.ObjectId): Promise<boolean> {
    const r = await Reservation.findOneAndUpdate(
      { _id: reservationId, tenantId: oid(actor.tenantId), status: 'ACTIVE' },
      { $set: { status: 'CONSUMED' }, $inc: { version: 1 } },
      { new: true, session },
    ).lean();
    if (!r) return false;
    for (const item of r.items) {
      const inv = await Inventory.findOneAndUpdate(
        {
          tenantId: r.tenantId,
          warehouseId: r.warehouseId,
          sku: item.sku,
          reserved: { $gte: item.quantity },
          onHand: { $gte: item.quantity },
        },
        { $inc: { reserved: -item.quantity!, onHand: -item.quantity!, version: 1 } },
        { new: true, session },
      ).lean();
      if (!inv) throw new AppError(ErrorCode.INTERNAL, `Stock underflow consuming ${item.sku}`);
      await StockLedger.create(
        [
          {
            tenantId: r.tenantId,
            inventoryId: inv._id,
            warehouseId: r.warehouseId,
            sku: item.sku,
            onHandDelta: -item.quantity!,
            reservedDelta: -item.quantity!,
            reason: 'CONSUME' satisfies LedgerReason,
            orderId: r.orderId,
            actorId: actor.userId ? oid(actor.userId) : null,
          },
        ],
        { session },
      );
    }
    return true;
  }

  /**
   * Expiry job: releases ACTIVE reservations past their expiry, one transaction each, and
   * returns their RESERVED orders to PENDING. TTL deletion is never used to release stock.
   */
  async releaseExpired(now = new Date(), batch = 100): Promise<number> {
    const due = await Reservation.find({ status: 'ACTIVE', expiresAt: { $lt: now } })
      .sort({ expiresAt: 1 })
      .limit(batch)
      .lean();
    let released = 0;
    for (const r of due) {
      const actor = systemActor(String(r.tenantId));
      const done = await inTransaction(async (session) => {
        // Never expire stock held for an approved or dispatched plan: the order owns it now.
        const owner = await Order.findOne({ _id: r.orderId, tenantId: r.tenantId }).session(session).lean();
        if (owner && ['PLANNED', 'DISPATCHED'].includes(owner.status)) return false;
        const ok = await this.releaseReservation(session, actor, r._id, 'EXPIRED', { expiresAt: { $lt: now } });
        if (!ok) return false;
        const order = await Order.findOneAndUpdate(
          { _id: r.orderId, tenantId: r.tenantId, status: 'RESERVED', reservationId: r._id },
          { $set: { status: 'PENDING', reservationId: null, warehouseId: null }, $inc: { version: 1 } },
          { new: true, session },
        ).lean();
        await recordAudit(session, actor, 'reservation.expired', 'reservation', r._id, {
          orderId: String(r.orderId),
          orderReturnedToPending: Boolean(order),
        });
        return true;
      });
      if (done) released++;
    }
    return released;
  }

  /** Used by order cancellation. */
  async cancelOrderTx(actor: Actor, orderId: string, version: number, reason?: string) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(orderId, 'order id');
    return inTransaction(async (session) => {
      const order = await Order.findOne({ _id, tenantId }).session(session).lean();
      if (!order) throw notFound('Order');
      if (order.version !== version) throw staleVersion('Order', { currentVersion: order.version });
      if (!['DRAFT', 'PENDING', 'RESERVED'].includes(order.status)) {
        if (order.status === 'PLANNED') {
          throw businessRule('Order is part of an approved plan; cancel the plan first');
        }
        throw invalidTransition(`Order cannot be cancelled from ${order.status}`);
      }
      let released = false;
      if (order.reservationId) {
        released = await this.releaseReservation(session, actor, order.reservationId, 'RELEASED');
      }
      const updated = await Order.findOneAndUpdate(
        { _id, tenantId, version },
        { $set: { status: 'CANCELLED' }, $inc: { version: 1 } },
        { new: true, session },
      ).lean();
      if (!updated) throw staleVersion('Order');
      await recordAudit(session, actor, 'order.cancelled', 'order', _id, {
        from: order.status,
        to: 'CANCELLED',
        reason,
        reservationReleased: released,
      });
      return updated;
    });
  }
}
