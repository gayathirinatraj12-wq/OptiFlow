import {
  createOrderSchema,
  ErrorCode,
  type CreateOrderRequest,
  type ImportOrdersResponse,
  type ImportRowError,
  type UpdateOrderRequest,
} from '@optiflow/contracts';
import { Order, Product } from '../db/models.js';
import { AppError, businessRule, invalidTransition, notFound, staleVersion, validationError } from '../errors.js';
import type { Actor } from '../http/context.js';
import { oid, paginate, recordAudit, requireObjectId, serialize } from './common.js';
import type { GraphService } from './graph.service.js';

type Destination = CreateOrderRequest['destination'];

export class OrdersService {
  constructor(private readonly graphs: GraphService) {}

  /** Derives total weight/volume from the product catalogue; unknown SKUs are rejected. */
  private async measure(tenantId: string, items: { sku: string; quantity: number }[]) {
    const skus = items.map((i) => i.sku);
    const products = await Product.find({ tenantId: oid(tenantId), sku: { $in: skus } }).lean();
    const bySku = new Map(products.map((p) => [p.sku, p]));
    const missing = skus.filter((s) => !bySku.has(s));
    if (missing.length > 0) throw validationError('Unknown SKU(s)', { missing });
    let weightG = 0;
    let volumeCm3 = 0;
    for (const i of items) {
      const p = bySku.get(i.sku)!;
      weightG += p.weightG * i.quantity;
      volumeCm3 += p.volumeCm3 * i.quantity;
    }
    return { weightG, volumeCm3 };
  }

  /** Resolves the destination to a node of the active graph; coordinates snap to the nearest node. */
  private async resolveDestination(tenantId: string, d: Destination) {
    const { graph } = await this.graphs.loadActive(tenantId);
    let nodeId = d.nodeId;
    if (nodeId !== undefined) {
      if (!graph.has(nodeId)) throw validationError(`Destination node ${nodeId} is not in the active graph`);
    } else {
      const idx = graph.nearestNode(d.location!.lat, d.location!.lng);
      nodeId = graph.nodeIds[idx]!;
    }
    const idx = graph.indexOf(nodeId)!;
    return {
      nodeId,
      location: d.location ?? { lat: graph.lat[idx]!, lng: graph.lng[idx]! },
      ...(d.address ? { address: d.address } : {}),
    };
  }

  /**
   * Idempotent create (FR-01, AC-02): an existing order with the same external reference is
   * returned unchanged (`created: false`). Concurrent duplicates are resolved by the unique
   * index on (tenantId, externalRef).
   */
  async create(actor: Actor, input: CreateOrderRequest): Promise<{ order: ReturnType<typeof serialize>; created: boolean }> {
    const tenantId = oid(actor.tenantId);
    const existing = await Order.findOne({ tenantId, externalRef: input.externalRef }).lean();
    if (existing) return { order: serialize(existing), created: false };
    const measures = await this.measure(actor.tenantId, input.items);
    const destination = await this.resolveDestination(actor.tenantId, input.destination);
    try {
      const doc = await Order.create({
        tenantId,
        externalRef: input.externalRef,
        status: input.draft ? 'DRAFT' : 'PENDING',
        items: input.items,
        ...measures,
        destination,
        window: input.window,
        priority: input.priority,
        serviceDurationSec: input.serviceDurationSec,
        requiredEquipment: input.requiredEquipment,
        dependsOnRefs: input.dependsOn,
      });
      await recordAudit(null, actor, 'order.created', 'order', doc._id, { status: doc.status });
      return { order: serialize(doc.toObject()), created: true };
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        const winner = await Order.findOne({ tenantId, externalRef: input.externalRef }).lean();
        if (winner) return { order: serialize(winner), created: false };
      }
      throw e;
    }
  }

  /** Bulk import: each row is validated and created independently with row-level errors. */
  async importRows(actor: Actor, rows: unknown[]): Promise<ImportOrdersResponse> {
    const result: ImportOrdersResponse = { created: 0, duplicates: 0, failed: 0, errors: [] };
    for (let i = 0; i < rows.length; i++) {
      const parsed = createOrderSchema.safeParse(rows[i]);
      const ref = (rows[i] as { externalRef?: unknown } | null)?.externalRef;
      const base: Pick<ImportRowError, 'row' | 'externalRef'> = {
        row: i,
        ...(typeof ref === 'string' ? { externalRef: ref } : {}),
      };
      if (!parsed.success) {
        result.failed++;
        result.errors.push({
          ...base,
          issues: parsed.error.issues.map((x) => ({ path: x.path.join('.'), message: x.message })),
        });
        continue;
      }
      try {
        const r = await this.create(actor, parsed.data);
        if (r.created) result.created++;
        else result.duplicates++;
      } catch (e) {
        result.failed++;
        result.errors.push({
          ...base,
          issues: [{ path: '', message: e instanceof Error ? e.message : 'Row failed' }],
        });
      }
    }
    return result;
  }

  list(actor: Actor, q: { limit: number; cursor?: string; status?: string; externalRef?: string; id?: string }) {
    return paginate(
      Order as never,
      {
        tenantId: oid(actor.tenantId),
        ...(q.status ? { status: q.status } : {}),
        ...(q.externalRef ? { externalRef: q.externalRef } : {}),
        ...(q.id ? { _id: oid(q.id) } : {}),
      },
      q,
    );
  }

  async get(actor: Actor, id: string) {
    const doc = await Order.findOne({ _id: requireObjectId(id), tenantId: oid(actor.tenantId) }).lean();
    if (!doc) throw notFound('Order');
    return serialize(doc);
  }

  /**
   * Version-checked edit. Items and destination can change only before stock is reserved;
   * a RESERVED order may still change priority, window and service time.
   */
  async update(actor: Actor, id: string, patch: UpdateOrderRequest) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(id);
    const current = await Order.findOne({ _id, tenantId }).lean();
    if (!current) throw notFound('Order');
    if (current.version !== patch.version) throw staleVersion('Order', { currentVersion: current.version });
    const structural = patch.items !== undefined || patch.destination !== undefined || patch.requiredEquipment !== undefined;
    if (structural && !['DRAFT', 'PENDING'].includes(current.status)) {
      throw businessRule(`Items, destination and equipment cannot change once an order is ${current.status}`);
    }
    if (!['DRAFT', 'PENDING', 'RESERVED'].includes(current.status)) {
      throw invalidTransition(`Order cannot be edited in status ${current.status}`);
    }
    const set: Record<string, unknown> = {};
    if (patch.items) Object.assign(set, { items: patch.items }, await this.measure(actor.tenantId, patch.items));
    if (patch.destination) set.destination = await this.resolveDestination(actor.tenantId, patch.destination);
    if (patch.window) set.window = patch.window;
    if (patch.priority !== undefined) set.priority = patch.priority;
    if (patch.serviceDurationSec !== undefined) set.serviceDurationSec = patch.serviceDurationSec;
    if (patch.requiredEquipment) set.requiredEquipment = patch.requiredEquipment;
    if (patch.dependsOn) set.dependsOnRefs = patch.dependsOn;
    const updated = await Order.findOneAndUpdate(
      { _id, tenantId, version: patch.version },
      { $set: set, $inc: { version: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw staleVersion('Order');
    await recordAudit(null, actor, 'order.updated', 'order', _id, { fields: Object.keys(set) });
    return serialize(updated);
  }

  /** DRAFT → PENDING. */
  async submit(actor: Actor, id: string, version: number) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(id);
    const updated = await Order.findOneAndUpdate(
      { _id, tenantId, version, status: 'DRAFT' },
      { $set: { status: 'PENDING' }, $inc: { version: 1 } },
      { new: true },
    ).lean();
    if (!updated) {
      const cur = await Order.findOne({ _id, tenantId }).lean();
      if (!cur) throw notFound('Order');
      if (cur.version !== version) throw staleVersion('Order');
      throw new AppError(ErrorCode.INVALID_TRANSITION, `Only DRAFT orders can be submitted (order is ${cur.status})`);
    }
    await recordAudit(null, actor, 'order.submitted', 'order', _id, { from: 'DRAFT', to: 'PENDING' });
    return serialize(updated);
  }
}
