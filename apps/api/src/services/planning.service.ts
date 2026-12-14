import { randomUUID } from 'node:crypto';
import {
  ALGORITHM_VERSION,
  DEFAULT_WEIGHTS,
  type PlanningDepot,
  type PlanningOrder,
  type PlanningVehicle,
  type PlanSolution,
  type SolveResult,
} from '@optiflow/algorithms';
import {
  assertTransition,
  ErrorCode,
  planTransitions,
  type CreatePlanRequest,
  type PlanStatus,
} from '@optiflow/contracts';
import type { ClientSession, Types } from 'mongoose';
import type { Config } from '../config.js';
import { inTransaction } from '../db/connection.js';
import { Order, Plan, Reservation, Trip, Vehicle, Warehouse } from '../db/models.js';
import { AppError, businessRule, invalidTransition, notFound, staleVersion } from '../errors.js';
import { systemActor, type Actor } from '../http/context.js';
import type { JobQueue } from '../queue.js';
import { enqueueEvent, oid, paginate, recordAudit, requireObjectId, serialize } from './common.js';
import type { GraphService } from './graph.service.js';
import type { InventoryService } from './inventory.service.js';
import type { PlanSolver } from './solver.js';

const DAY = 86_400;

export interface SnapshotRefs {
  graphId: string;
  graphVersion: number;
  orders: { id: string; version: number; reservationId: string | null }[];
  reservations: { id: string; version: number }[];
  vehicles: { id: string; version: number }[];
  warehouses?: { id: string; version: number }[];
}

export interface PlanSnapshot {
  dayStart: number;
  depots: PlanningDepot[];
  vehicles: PlanningVehicle[];
  orders: PlanningOrder[];
}

export interface StaleReason {
  entity: 'graph' | 'order' | 'reservation' | 'vehicle' | 'warehouse';
  id: string;
  reason: string;
}

/**
 * RFC 4180 quoting plus spreadsheet formula neutralisation: imported identifiers (e.g. node
 * ids) must not execute as formulas or break columns when the export is opened in Excel.
 */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
}

function summarize(result: SolveResult<PlanSolution>) {
  return {
    status: result.status,
    algorithm: result.solution?.algorithm ?? null,
    objective: result.objective,
    unserved: result.solution?.unserved ?? [],
    routes: result.solution?.routes.length ?? 0,
    metrics: result.metrics,
    warnings: result.warnings,
  };
}

export class PlanningService {
  constructor(
    private readonly config: Config,
    private readonly graphs: GraphService,
    private readonly inventory: InventoryService,
    private readonly queue: () => JobQueue,
  ) {}

  /**
   * Snapshots pending work, fleet and graph version, stores the exact planning input and
   * queues the optimisation job (PRD journey step 4). Returns immediately (HTTP 202).
   */
  async createPlan(actor: Actor, req: CreatePlanRequest) {
    const tenantId = oid(actor.tenantId);
    const active = await Plan.countDocuments({ tenantId, status: { $in: ['QUEUED', 'RUNNING'] } });
    if (active >= this.config.MAX_ACTIVE_JOBS_PER_TENANT) {
      throw new AppError(ErrorCode.RATE_LIMITED, 'Too many plans are already queued or running; wait for them to finish', {
        active,
        max: this.config.MAX_ACTIVE_JOBS_PER_TENANT,
      });
    }
    const graph = await this.graphs.loadActive(actor.tenantId);
    const dayStart = Math.floor(req.planningDate.getTime() / 1000 / DAY) * DAY;

    const orders = await Order.find({
      tenantId,
      status: { $in: ['PENDING', 'RESERVED'] },
      ...(req.orderIds ? { _id: { $in: req.orderIds.map(oid) } } : {}),
    })
      .sort({ _id: 1 })
      .limit(5_000)
      .lean();
    if (orders.length === 0) throw new AppError(ErrorCode.BUSINESS_RULE, 'There are no pending or reserved orders to plan');
    const reservationIds = orders.map((o) => o.reservationId).filter((x): x is Types.ObjectId => Boolean(x));
    const reservations = await Reservation.find({ _id: { $in: reservationIds }, tenantId }).lean();
    const resById = new Map(reservations.map((r) => [String(r._id), r]));
    const vehicles = await Vehicle.find({
      tenantId,
      status: { $in: ['AVAILABLE', 'MAINTENANCE'] },
      ...(req.vehicleIds ? { _id: { $in: req.vehicleIds.map(oid) } } : {}),
    })
      .sort({ _id: 1 })
      .lean();
    const warehouses = await Warehouse.find({ tenantId }).lean();
    const refToId = new Map(orders.map((o) => [o.externalRef, String(o._id)]));
    // Dependencies outside the snapshot that are already delivered are satisfied; drop them.
    const outsideRefs = [...new Set(orders.flatMap((o) => o.dependsOnRefs))].filter((r) => !refToId.has(r));
    const satisfied = new Set(
      outsideRefs.length
        ? (await Order.find({ tenantId, externalRef: { $in: outsideRefs }, status: 'DELIVERED' }, { externalRef: 1 }).lean()).map(
            (o) => o.externalRef,
          )
        : [],
    );
    const now = Date.now();

    const snapshot: PlanSnapshot = {
      dayStart,
      depots: warehouses.map((w) => ({ id: String(w._id), nodeId: w.nodeId })),
      vehicles: vehicles.map((v) => ({
        id: String(v._id),
        depotId: String(v.depotWarehouseId),
        capacity: { weightG: v.capacity!.weightG!, volumeCm3: v.capacity!.volumeCm3! },
        equipment: v.equipment,
        shiftStart: dayStart + v.shift!.startSec!,
        shiftEnd: dayStart + v.shift!.endSec!,
        costPerKmMinor: v.costPerKmMinor ?? 0,
        fixedCostMinor: v.fixedCostMinor ?? 0,
        available: v.status === 'AVAILABLE',
      })),
      orders: orders.map((o) => {
        const r = o.reservationId ? resById.get(String(o.reservationId)) : undefined;
        const reserved =
          o.status === 'RESERVED' && r?.status === 'ACTIVE' && r.expiresAt.getTime() > now;
        return {
          id: String(o._id),
          depotId: reserved ? String(o.warehouseId) : '',
          nodeId: o.destination!.nodeId,
          weightG: o.weightG,
          volumeCm3: o.volumeCm3,
          priority: o.priority,
          earliest: o.window!.earliest.getTime() / 1000,
          latest: o.window!.latest.getTime() / 1000,
          hardWindow: o.window!.hard ?? true,
          serviceSec: o.serviceDurationSec,
          requiredEquipment: o.requiredEquipment,
          dependsOn: o.dependsOnRefs
            .filter((ref) => !satisfied.has(ref))
            .map((ref) => refToId.get(ref) ?? `missing:${ref}`),
          reserved,
        };
      }),
    };
    const snapshotRefs: SnapshotRefs = {
      graphId: graph.id,
      graphVersion: graph.version,
      orders: orders.map((o) => ({
        id: String(o._id),
        version: o.version,
        reservationId: o.reservationId ? String(o.reservationId) : null,
      })),
      reservations: reservations.map((r) => ({ id: String(r._id), version: r.version })),
      vehicles: vehicles.map((v) => ({ id: String(v._id), version: v.version })),
      warehouses: warehouses.map((w) => ({ id: String(w._id), version: w.version })),
    };
    const plan = await Plan.create({
      tenantId,
      status: 'QUEUED',
      request: req,
      snapshot,
      snapshotRefs,
      progress: { stage: 'queued', percent: 0 },
      createdBy: oid(actor.userId!),
    });
    await recordAudit(null, actor, 'plan.created', 'plan', plan._id, {
      orders: orders.length,
      vehicles: vehicles.length,
      graphVersion: graph.version,
    });
    await this.queue().enqueuePlan(String(plan._id));
    return { id: String(plan._id), status: plan.status };
  }

  private async setProgress(
    planId: Types.ObjectId,
    tenantId: string,
    stage: string,
    percent: number,
    version: number,
    jobToken: string,
  ) {
    const updated = await Plan.updateOne(
      { _id: planId, status: 'RUNNING', jobToken },
      { progress: { stage, percent } },
    );
    if (!updated.matchedCount) throw new Error('Plan execution was cancelled or replaced');
    await enqueueEvent(null, tenantId, 'plan.progress', planId, version, { stage, percent });
  }

  /** Worker entry point: runs baseline + optimized planning and stores the candidate. */
  async runPlanJob(
    planId: string,
    solver: PlanSolver,
    attempt: { maxAttempts?: number; number?: number } = {},
  ): Promise<void> {
    const _id = requireObjectId(planId, 'plan id');
    const jobToken = randomUUID();
    const leaseMs = this.config.PLAN_DEADLINE_MS * 2 + 30_000;
    const claim = () =>
      Plan.findOneAndUpdate(
        {
          _id,
          $or: [
            { status: 'QUEUED' },
            { status: 'RUNNING', jobLeaseUntil: { $lte: new Date() } },
            { status: 'RUNNING', jobLeaseUntil: null },
          ],
        },
        {
          $set: { status: 'RUNNING', jobToken, jobLeaseUntil: new Date(Date.now() + leaseMs) },
          $inc: { version: 1, jobAttempts: 1 },
        },
        { new: true },
      ).lean();
    let plan = await claim();
    while (!plan) {
      const current = await Plan.findById(_id, { status: 1 }).lean();
      if (!current || current.status !== 'RUNNING') return;
      // A duplicate waits for the owner; an abandoned lease can be reclaimed after a crash.
      await new Promise((resolve) => setTimeout(resolve, 100));
      plan = await claim();
    }
    if (!plan) return; // cancelled, or already finished by a previous attempt
    const tenantId = String(plan.tenantId);
    const actor = systemActor(tenantId);
    let renewing = false;
    const heartbeat = setInterval(() => {
      if (renewing) return;
      renewing = true;
      void Plan.updateOne(
        { _id, status: 'RUNNING', jobToken },
        { jobLeaseUntil: new Date(Date.now() + leaseMs) },
      )
        .catch(() => undefined)
        .finally(() => {
          renewing = false;
        });
    }, 10_000);
    heartbeat.unref();
    try {
      await this.setProgress(_id, tenantId, 'loading', 10, plan.version, jobToken);
      const refs = plan.snapshotRefs as SnapshotRefs;
      const snapshot = plan.snapshot as PlanSnapshot;
      const request = plan.request as CreatePlanRequest;
      const graph = await this.graphs.load(tenantId, refs.graphId);
      await this.setProgress(_id, tenantId, 'optimizing', 30, plan.version, jobToken);
      const out = await solver({
        nodes: graph.nodes,
        edges: graph.edges,
        depots: snapshot.depots,
        vehicles: snapshot.vehicles,
        orders: snapshot.orders,
        weights: { ...DEFAULT_WEIGHTS, ...request.weights },
        deadlineMs: Math.min(request.deadlineMs ?? this.config.PLAN_DEADLINE_MS, this.config.PLAN_DEADLINE_MS),
        seed: request.seed ?? 1,
      });
      const { optimized, baseline } = out;
      const ok = optimized.solution !== null;
      const status: PlanStatus = ok ? 'CANDIDATE' : 'FAILED';
      const updated = await Plan.findOneAndUpdate(
        { _id, status: 'RUNNING', jobToken, jobLeaseUntil: { $gt: new Date() } },
        {
          $set: {
            status,
            jobToken: null,
            jobLeaseUntil: null,
            algorithm: optimized.solution?.algorithm ?? null,
            algorithmVersion: optimized.solution?.algorithmVersion ?? ALGORITHM_VERSION,
            candidate: optimized.solution,
            objective: optimized.objective,
            violations: optimized.violations,
            unserved: optimized.solution?.unserved ?? [],
            warnings: optimized.warnings,
            metrics: { ...optimized.metrics, solveStatus: optimized.status },
            baseline: { ...summarize(baseline), solution: baseline.solution },
            validation: {
              passed: ok && optimized.violations.length === 0,
              violations: optimized.violations.length,
              checkedAt: new Date(),
              validator: 'independent-v1',
            },
            error: ok
              ? null
              : (optimized.violations[0]?.message ?? optimized.warnings[0] ?? optimized.status),
            progress: { stage: ok ? 'done' : 'failed', percent: 100 },
          },
          $inc: { version: 1 },
        },
        { new: true },
      ).lean();
      if (!updated) return;
      await recordAudit(null, actor, ok ? 'plan.candidate' : 'plan.failed', 'plan', _id, {
        solveStatus: optimized.status,
        unserved: updated.unserved?.length ?? 0,
      });
      await enqueueEvent(null, tenantId, ok ? 'plan.ready' : 'plan.failed', _id, updated.version, {
        status,
        ...(ok ? {} : { error: updated.error }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const finalAttempt = (attempt.number ?? plan.jobAttempts) >= (attempt.maxAttempts ?? 3);
      const failed = await Plan.findOneAndUpdate(
        { _id, status: 'RUNNING', jobToken },
        {
          $set: {
            status: finalAttempt ? 'FAILED' : 'QUEUED',
            error: message,
            jobToken: null,
            jobLeaseUntil: null,
            progress: {
              stage: finalAttempt ? 'failed' : 'retrying',
              percent: finalAttempt ? 100 : 0,
            },
          },
          $inc: { version: 1 },
        },
        { new: true },
      ).lean();
      if (failed)
        await enqueueEvent(
          null,
          tenantId,
          finalAttempt ? 'plan.failed' : 'plan.progress',
          _id,
          failed.version,
          finalAttempt ? { error: message } : { stage: 'retrying', percent: 0 },
        );
      throw err;
    } finally {
      clearInterval(heartbeat);
    }
  }

  list(actor: Actor, page: { limit: number; cursor?: string }) {
    return paginate(Plan as never, { tenantId: oid(actor.tenantId) }, page, {
      snapshot: 0,
      candidate: 0,
      baseline: 0,
    });
  }

  async get(actor: Actor, id: string) {
    const plan = await Plan.findOne({ _id: requireObjectId(id), tenantId: oid(actor.tenantId) }, { snapshot: 0 }).lean();
    if (!plan) throw notFound('Plan');
    return serialize(plan);
  }

  /** Compares the snapshot's versions with current state (PRD FR-12, AC-14). */
  private async findStaleness(session: ClientSession, tenantId: Types.ObjectId, refs: SnapshotRefs, solution: PlanSolution) {
    const reasons: StaleReason[] = [];
    const active = await this.graphs.activeVersion(String(tenantId));
    if (!active || String(active._id) !== refs.graphId) {
      reasons.push({ entity: 'graph', id: refs.graphId, reason: 'The road graph changed since planning' });
    }
    const servedIds = new Set(solution.routes.flatMap((r) => r.stops.map((s) => s.orderId)));
    const usedVehicles = new Set(solution.routes.map((r) => r.vehicleId));
    const usedDepots = new Set(solution.routes.map((r) => r.depotId));
    const warehouseRefs = new Map((refs.warehouses ?? []).map((w) => [w.id, w.version]));
    for (const id of usedDepots) {
      const version = warehouseRefs.get(id);
      if (version === undefined) {
        reasons.push({
          entity: 'warehouse',
          id,
          reason: 'Snapshot lacks warehouse versions; generate a new plan',
        });
        continue;
      }
      // A real write locks the depot against concurrent edits until approval commits.
      // Version alone is unchanged so independent candidates remain comparable.
      const locked = await Warehouse.updateOne(
        { _id: oid(id), tenantId, version },
        { $inc: { planningFence: 1 } },
        { session },
      );
      if (locked.matchedCount !== 1)
        reasons.push({
          entity: 'warehouse',
          id,
          reason: 'Warehouse changed or was removed since planning',
        });
    }
    const orderRefs = refs.orders.filter((o) => servedIds.has(o.id));
    const orders = await Order.find({ _id: { $in: orderRefs.map((o) => oid(o.id)) }, tenantId }).session(session).lean();
    const orderById = new Map(orders.map((o) => [String(o._id), o]));
    for (const ref of orderRefs) {
      const cur = orderById.get(ref.id);
      if (!cur || cur.version !== ref.version || cur.status !== 'RESERVED') {
        reasons.push({ entity: 'order', id: ref.id, reason: 'Order changed since planning' });
      }
    }
    const resRefs = new Map(refs.reservations.map((r) => [r.id, r.version]));
    const resIds = orderRefs.map((o) => o.reservationId).filter((x): x is string => Boolean(x));
    const reservations = await Reservation.find({ _id: { $in: resIds.map(oid) }, tenantId }).session(session).lean();
    const now = Date.now();
    for (const r of reservations) {
      if (r.status !== 'ACTIVE' || r.expiresAt.getTime() <= now || resRefs.get(String(r._id)) !== r.version) {
        reasons.push({ entity: 'reservation', id: String(r._id), reason: `Reservation is ${r.status === 'ACTIVE' ? 'expired or changed' : r.status}` });
      }
    }
    if (reservations.length !== resIds.length) {
      reasons.push({ entity: 'reservation', id: '', reason: 'A reservation no longer exists' });
    }
    const vehRefs = new Map(refs.vehicles.map((v) => [v.id, v.version]));
    const vehicles = await Vehicle.find({ _id: { $in: [...usedVehicles].map(oid) }, tenantId }).session(session).lean();
    for (const v of vehicles) {
      if (v.status !== 'AVAILABLE' || vehRefs.get(String(v._id)) !== v.version) {
        reasons.push({ entity: 'vehicle', id: String(v._id), reason: 'Vehicle changed or is no longer available' });
      }
    }
    if (vehicles.length !== usedVehicles.size) reasons.push({ entity: 'vehicle', id: '', reason: 'A vehicle no longer exists' });
    return reasons;
  }

  /**
   * Explicit dispatcher approval (FR-12): in one transaction, revalidate every input version;
   * if anything changed the plan becomes STALE (409). Otherwise create trips, move orders to
   * PLANNED and vehicles to ASSIGNED, extend reservations to cover the trip, and emit events.
   */
  async approve(actor: Actor, id: string, version: number) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(id);
    const result = await inTransaction(async (session) => {
      const plan = await Plan.findOne({ _id, tenantId }).session(session).lean();
      if (!plan) throw notFound('Plan');
      if (plan.version !== version) throw staleVersion('Plan', { currentVersion: plan.version });
      assertTransition('plan', planTransitions, plan.status as PlanStatus, 'APPROVED');
      const solution = plan.candidate as PlanSolution;
      if (solution.routes.length === 0) {
        throw businessRule('This plan serves no orders; there is nothing to approve');
      }
      const reasons = await this.findStaleness(session, tenantId, plan.snapshotRefs as SnapshotRefs, solution);
      if (reasons.length > 0) {
        const stale = await Plan.findOneAndUpdate(
          { _id, version },
          { $set: { status: 'STALE', error: 'Inputs changed since planning' }, $inc: { version: 1 } },
          { new: true, session },
        ).lean();
        await recordAudit(session, actor, 'plan.stale', 'plan', _id, { reasons });
        await enqueueEvent(session, actor.tenantId, 'plan.failed', _id, stale!.version, { error: 'STALE' });
        return { stale: reasons };
      }

      const vehicles = await Vehicle.find({ _id: { $in: solution.routes.map((r) => oid(r.vehicleId)) }, tenantId })
        .session(session)
        .lean();
      const vehicleById = new Map(vehicles.map((v) => [String(v._id), v]));
      const orderDocs = await Order.find({ _id: { $in: solution.routes.flatMap((r) => r.stops.map((s) => oid(s.orderId))) }, tenantId })
        .session(session)
        .lean();
      const orderById = new Map(orderDocs.map((o) => [String(o._id), o]));
      for (const route of solution.routes) {
        const v = vehicleById.get(route.vehicleId)!;
        const [trip] = await Trip.create(
          [
            {
              tenantId,
              planId: _id,
              vehicleId: v._id,
              driverId: v.driverId ?? null,
              depotWarehouseId: oid(route.depotId),
              stops: route.stops.map((s, k) => ({
                orderId: oid(s.orderId),
                nodeId: s.nodeId,
                sequence: k,
                plannedArrival: new Date(s.arrival * 1000),
                plannedServiceStart: new Date(s.serviceStart * 1000),
                plannedDeparture: new Date(s.departure * 1000),
                eta: new Date(s.arrival * 1000),
              })),
              legs: route.legs.map((l) => ({ nodes: l.nodes, distanceM: l.distanceM, durationSec: l.durationSec })),
              plannedDistanceM: route.distanceM,
              loadWeightG: route.loadWeightG,
              loadVolumeCm3: route.loadVolumeCm3,
              capacityWeightG: v.capacity!.weightG!,
              capacityVolumeCm3: v.capacity!.volumeCm3!,
              plannedStart: new Date(route.startTime * 1000),
              plannedEnd: new Date(route.endTime * 1000),
              status: 'PLANNED',
            },
          ],
          { session },
        );
        const moved = await Vehicle.updateOne(
          { _id: v._id, tenantId, version: v.version, status: 'AVAILABLE' },
          { $set: { status: 'ASSIGNED' }, $inc: { version: 1 } },
          { session },
        );
        if (moved.modifiedCount !== 1) throw staleVersion('Vehicle');
        for (const stop of route.stops) {
          const o = orderById.get(stop.orderId)!;
          const changed = await Order.updateOne(
            { _id: o._id, tenantId, version: o.version, status: 'RESERVED' },
            { $set: { status: 'PLANNED', planId: _id }, $inc: { version: 1 } },
            { session },
          );
          if (changed.modifiedCount !== 1) throw staleVersion('Order');
          // Keep stock held until the trip can be dispatched and completed — at least a full
          // reservation TTL from now, even when the planning day is in the past.
          const holdUntil = Math.max((route.endTime + DAY) * 1000, Date.now() + this.config.RESERVATION_TTL_SEC * 1000);
          await Reservation.updateOne(
            { _id: o.reservationId, status: 'ACTIVE' },
            { $max: { expiresAt: new Date(holdUntil) } },
            { session },
          );
        }
        await enqueueEvent(session, actor.tenantId, 'trip.updated', trip!._id, 0, {
          status: 'PLANNED',
          driverId: v.driverId ? String(v.driverId) : null,
        });
      }
      const approved = await Plan.findOneAndUpdate(
        { _id, version },
        { $set: { status: 'APPROVED', approvedBy: oid(actor.userId!), approvedAt: new Date() }, $inc: { version: 1 } },
        { new: true, session, projection: { snapshot: 0 } },
      ).lean();
      if (!approved) throw staleVersion('Plan');
      await recordAudit(session, actor, 'plan.approved', 'plan', _id, { trips: solution.routes.length });
      return { plan: approved };
    });
    if ('stale' in result) {
      throw new AppError(ErrorCode.STALE_VERSION, 'Plan is stale: its inputs changed since it was generated', {
        reasons: result.stale,
      });
    }
    return serialize(result.plan);
  }

  /**
   * Dispatches an approved plan (FR-12). Stock is consumed here; every step is guarded by
   * the current state, so repeating the call (with or without an idempotency key) never
   * double-decrements stock (AC-17).
   */
  async dispatch(actor: Actor, id: string) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(id);
    const plan = await inTransaction(async (session) => {
      const plan = await Plan.findOne({ _id, tenantId }, { snapshot: 0 }).session(session).lean();
      if (!plan) throw notFound('Plan');
      if (plan.status === 'DISPATCHED' || plan.status === 'COMPLETED') return plan; // already done
      if (plan.status !== 'APPROVED') throw invalidTransition(`Only APPROVED plans can be dispatched (plan is ${plan.status})`);
      const trips = await Trip.find({ planId: _id, tenantId, status: 'PLANNED' }).session(session).lean();
      for (const trip of trips) {
        for (const stop of trip.stops) {
          const order = await Order.findOneAndUpdate(
            { _id: stop.orderId, tenantId, status: 'PLANNED' },
            { $set: { status: 'DISPATCHED' }, $inc: { version: 1 } },
            { new: true, session },
          ).lean();
          if (!order) continue; // already dispatched by an earlier, committed attempt
          // Dispatch must take the stock; if the reservation is gone, roll everything back.
          const consumed = order.reservationId
            ? await this.inventory.consumeReservation(session, actor, order.reservationId)
            : false;
          if (!consumed) {
            throw businessRule(`Order ${order.externalRef} no longer has an active stock reservation; cancel and replan`, {
              orderId: String(order._id),
            });
          }
        }
        const t = await Trip.findOneAndUpdate(
          { _id: trip._id, status: 'PLANNED' },
          { $set: { status: 'DISPATCHED' }, $inc: { version: 1 } },
          { new: true, session },
        ).lean();
        await enqueueEvent(session, actor.tenantId, 'trip.updated', trip._id, t?.version ?? 0, {
          status: 'DISPATCHED',
          driverId: trip.driverId ? String(trip.driverId) : null,
        });
      }
      const dispatched = await Plan.findOneAndUpdate(
        { _id, status: 'APPROVED' },
        { $set: { status: 'DISPATCHED', dispatchedAt: new Date() }, $inc: { version: 1 } },
        { new: true, session, projection: { snapshot: 0 } },
      ).lean();
      await recordAudit(session, actor, 'plan.dispatched', 'plan', _id, { trips: trips.length });
      return dispatched!;
    });
    return serialize(plan);
  }

  /** Cancels a candidate or approved (not yet dispatched) plan, undoing approval effects. */
  async cancel(actor: Actor, id: string, version: number) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(id);
    const plan = await inTransaction(async (session) => {
      const plan = await Plan.findOne({ _id, tenantId }).session(session).lean();
      if (!plan) throw notFound('Plan');
      if (plan.version !== version) throw staleVersion('Plan');
      assertTransition('plan', planTransitions, plan.status as PlanStatus, 'CANCELLED');
      if (plan.status === 'APPROVED') {
        const trips = await Trip.find({ planId: _id, tenantId }).session(session).lean();
        for (const trip of trips) {
          await Trip.updateOne({ _id: trip._id }, { $set: { status: 'CANCELLED' }, $inc: { version: 1 } }, { session });
          await Vehicle.updateOne(
            { _id: trip.vehicleId, status: 'ASSIGNED' },
            { $set: { status: 'AVAILABLE' }, $inc: { version: 1 } },
            { session },
          );
          await Order.updateMany(
            { _id: { $in: trip.stops.map((s) => s.orderId) }, status: 'PLANNED' },
            { $set: { status: 'RESERVED', planId: null }, $inc: { version: 1 } },
            { session },
          );
        }
      }
      const cancelled = await Plan.findOneAndUpdate(
        { _id, version },
        { $set: { status: 'CANCELLED' }, $inc: { version: 1 } },
        { new: true, session, projection: { snapshot: 0 } },
      ).lean();
      await recordAudit(session, actor, 'plan.cancelled', 'plan', _id, { from: plan.status });
      return cancelled!;
    });
    return serialize(plan);
  }

  /** FR-18 export without personal data: addresses and credentials are never included. */
  async exportPlan(actor: Actor, id: string, format: 'json' | 'csv') {
    const plan = await Plan.findOne({ _id: requireObjectId(id), tenantId: oid(actor.tenantId) }, { snapshot: 0 }).lean();
    if (!plan) throw notFound('Plan');
    const solution = plan.candidate as PlanSolution | null;
    const refs = plan.snapshotRefs as SnapshotRefs | null;
    const summary = {
      planId: String(plan._id),
      status: plan.status,
      algorithm: plan.algorithm,
      algorithmVersion: plan.algorithmVersion,
      graphVersion: refs?.graphVersion ?? null,
      objective: plan.objective,
      baseline: plan.baseline ? { objective: (plan.baseline as { objective: unknown }).objective, unserved: (plan.baseline as { unserved: unknown[] }).unserved?.length ?? 0 } : null,
      unserved: plan.unserved,
      warnings: plan.warnings,
      metrics: plan.metrics,
      routes: (solution?.routes ?? []).map((r) => ({
        vehicleId: r.vehicleId,
        depotId: r.depotId,
        distanceM: r.distanceM,
        durationSec: r.durationSec,
        costMinor: r.costMinor,
        loadWeightG: r.loadWeightG,
        loadVolumeCm3: r.loadVolumeCm3,
        stops: r.stops.map((s) => ({ orderId: s.orderId, nodeId: s.nodeId, arrival: s.arrival, departure: s.departure })),
      })),
    };
    if (format === 'json') return { contentType: 'application/json', body: JSON.stringify(summary, null, 2) };
    const lines = ['vehicleId,sequence,orderId,nodeId,arrivalUtc,departureUtc'];
    for (const r of summary.routes) {
      r.stops.forEach((s, k) =>
        lines.push(
          [r.vehicleId, k, s.orderId, s.nodeId, new Date(s.arrival * 1000).toISOString(), new Date(s.departure * 1000).toISOString()]
            .map(csvCell)
            .join(','),
        ),
      );
    }
    return { contentType: 'text/csv', body: `${lines.join('\n')}\n` };
  }
}
