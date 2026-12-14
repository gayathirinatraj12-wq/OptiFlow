import type {
  PaginationQuery,
  ProductInput,
  VehicleInput,
  WarehouseInput,
} from '@optiflow/contracts';
import {
  ErrorCode,
  vehicleTransitions,
  assertTransition,
  type VehicleStatus,
} from '@optiflow/contracts';
import type { ClientSession, Model } from 'mongoose';
import { inTransaction } from '../db/connection.js';
import { Product, Trip, User, Vehicle, Warehouse } from '../db/models.js';
import { AppError, notFound, staleVersion } from '../errors.js';
import type { Actor } from '../http/context.js';
import { oid, paginate, recordAudit, requireObjectId, serialize } from './common.js';

type Versioned = { version: number };

async function updateVersioned(
  model: Model<never>,
  actor: Actor,
  entity: string,
  id: string,
  patch: Record<string, unknown> & Versioned,
  session: ClientSession | null = null,
) {
  const { version, ...fields } = patch;
  const _id = requireObjectId(id);
  const updated = await model
    .findOneAndUpdate(
      { _id, tenantId: oid(actor.tenantId), version } as never,
      { $set: fields, $inc: { version: 1 } } as never,
      { new: true, session },
    )
    .lean();
  if (!updated) {
    const exists = await model
      .exists({ _id, tenantId: oid(actor.tenantId) } as never)
      .session(session);
    throw exists ? staleVersion(entity) : notFound(entity);
  }
  await recordAudit(session, actor, `${entity.toLowerCase()}.updated`, entity.toLowerCase(), _id, {
    fields: Object.keys(fields),
  });
  return serialize(updated as { _id: unknown });
}

export class MasterDataService {
  // ---- Warehouses -------------------------------------------------------------------------
  async createWarehouse(actor: Actor, input: WarehouseInput) {
    const doc = await Warehouse.create({
      ...input,
      tenantId: oid(actor.tenantId),
      location: { type: 'Point', coordinates: [input.location.lng, input.location.lat] },
    });
    await recordAudit(null, actor, 'warehouse.created', 'warehouse', doc._id);
    return serialize(doc.toObject());
  }

  listWarehouses(actor: Actor, page: PaginationQuery) {
    return paginate(Warehouse as never, { tenantId: oid(actor.tenantId) }, page);
  }

  updateWarehouse(actor: Actor, id: string, patch: Partial<WarehouseInput> & Versioned) {
    const { location, ...rest } = patch;
    return updateVersioned(Warehouse as never, actor, 'Warehouse', id, {
      ...rest,
      ...(location ? { location: { type: 'Point', coordinates: [location.lng, location.lat] } } : {}),
    });
  }

  // ---- Products ---------------------------------------------------------------------------
  async createProduct(actor: Actor, input: ProductInput) {
    const doc = await Product.create({ ...input, tenantId: oid(actor.tenantId) });
    await recordAudit(null, actor, 'product.created', 'product', doc._id, { sku: input.sku });
    return serialize(doc.toObject());
  }

  listProducts(actor: Actor, page: PaginationQuery) {
    return paginate(Product as never, { tenantId: oid(actor.tenantId) }, page);
  }

  updateProduct(actor: Actor, id: string, patch: Partial<ProductInput> & Versioned) {
    return updateVersioned(Product as never, actor, 'Product', id, patch);
  }

  // ---- Vehicles ---------------------------------------------------------------------------
  private async checkVehicleRefs(actor: Actor, input: Partial<VehicleInput>) {
    const tenantId = oid(actor.tenantId);
    if (input.depotWarehouseId && !(await Warehouse.exists({ _id: oid(input.depotWarehouseId), tenantId }))) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Depot warehouse does not exist');
    }
    if (input.driverId) {
      const driver = await User.findOne({ _id: oid(input.driverId), tenantId }).lean();
      if (!driver || driver.role !== 'DRIVER') {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'driverId must reference a DRIVER user');
      }
    }
  }

  async createVehicle(actor: Actor, input: VehicleInput) {
    await this.checkVehicleRefs(actor, input);
    const doc = await Vehicle.create({
      ...input,
      tenantId: oid(actor.tenantId),
      depotWarehouseId: oid(input.depotWarehouseId),
      driverId: input.driverId ? oid(input.driverId) : null,
    });
    await recordAudit(null, actor, 'vehicle.created', 'vehicle', doc._id);
    return serialize(doc.toObject());
  }

  listVehicles(actor: Actor, page: PaginationQuery) {
    return paginate(Vehicle as never, { tenantId: oid(actor.tenantId) }, page);
  }

  async updateVehicle(actor: Actor, id: string, patch: Partial<VehicleInput> & Versioned) {
    await this.checkVehicleRefs(actor, patch);
    return inTransaction(async (session) => {
      const touchesAssignment =
        patch.status !== undefined ||
        patch.depotWarehouseId !== undefined ||
        patch.capacity !== undefined ||
        patch.driverId !== undefined;
      if (touchesAssignment) {
        const tenantId = oid(actor.tenantId);
        const current = await Vehicle.findOne({ _id: requireObjectId(id), tenantId })
          .session(session)
          .lean();
        if (!current) throw notFound('Vehicle');
        // ASSIGNED / IN_TRANSIT are owned by plan approval and trips, never set by hand, and a
        // vehicle with a live trip cannot change depot, capacity or status underneath it.
        const live = await Trip.exists({
          tenantId,
          vehicleId: current._id,
          status: { $nin: ['COMPLETED', 'CANCELLED'] },
        }).session(session);
        if (live)
          throw new AppError(
            ErrorCode.BUSINESS_RULE,
            'Vehicle has an active trip; finish or cancel it first',
          );
        if (patch.status && current.status !== patch.status) {
          if (
            ['ASSIGNED', 'IN_TRANSIT'].includes(patch.status) ||
            ['ASSIGNED', 'IN_TRANSIT'].includes(current.status)
          ) {
            throw new AppError(
              ErrorCode.BUSINESS_RULE,
              'Assignment states are managed by plans and trips',
            );
          }
          assertTransition(
            'vehicle',
            vehicleTransitions,
            current.status as VehicleStatus,
            patch.status,
          );
        }
      }
      const { depotWarehouseId, driverId, ...rest } = patch;
      return updateVersioned(
        Vehicle as never,
        actor,
        'Vehicle',
        id,
        {
          ...rest,
          ...(depotWarehouseId ? { depotWarehouseId: oid(depotWarehouseId) } : {}),
          ...(driverId !== undefined ? { driverId: driverId ? oid(driverId) : null } : {}),
        },
        session,
      );
    });
  }

  // ---- Users ------------------------------------------------------------------------------
  listUsers(actor: Actor, page: PaginationQuery) {
    return paginate(User as never, { tenantId: oid(actor.tenantId) }, page, { passwordHash: 0 });
  }

  updateUser(actor: Actor, id: string, patch: { version: number; name?: string; role?: string; active?: boolean }) {
    if (id === actor.userId && (patch.role !== undefined || patch.active === false)) {
      throw new AppError(ErrorCode.BUSINESS_RULE, 'You cannot change your own role or deactivate yourself');
    }
    return updateVersioned(User as never, actor, 'User', id, patch);
  }
}
