import { OrderStatus } from '@optiflow/contracts';
import { Inventory, Order, Plan, Trip, Warehouse } from '../db/models.js';
import type { Actor } from '../http/context.js';
import { oid } from './common.js';

export interface AnalyticsSummary {
  generatedAt: string;
  orders: {
    byStatus: Record<string, number>;
    total: number;
    /** Not yet delivered and not terminal: DRAFT…DISPATCHED. */
    open: number;
    delivered: number;
    failed: number;
    cancelled: number;
    /** Unserved orders in the most recent candidate/approved plan; null when there is none. */
    unservedInLatestPlan: number | null;
  };
  /** Delivered orders with a valid window that arrived by `latest`; null when the denominator is 0. */
  onTimeRate: number | null;
  onTimeDenominator: number;
  distance: { plannedM: number | null; actualM: number | null; completedTrips: number };
  /** used / available capacity per dimension over non-cancelled trips; null when no trips. */
  utilization: { weight: number | null; volume: number | null; trips: number };
  stock: { warehouseId: string; name: string; onHand: number; reserved: number; available: number }[];
  exceptions: { failedStops: number; failedOrders: number; stalePlans: number; failedPlans: number };
}

/** FR-16 operational dashboard metrics; every figure is computed from the records (AC-21). */
export class AnalyticsService {
  async summary(actor: Actor): Promise<AnalyticsSummary> {
    const tenantId = oid(actor.tenantId);
    const [statusAgg, onTimeAgg, tripAgg, stockAgg, warehouses, failedStopsAgg, planAgg, latestPlan] =
      await Promise.all([
        Order.aggregate<{ _id: string; n: number }>([
          { $match: { tenantId } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]),
        Order.aggregate<{ _id: null; denominator: number; onTime: number }>([
          {
            $match: {
              tenantId,
              status: 'DELIVERED',
              deliveredAt: { $ne: null },
              $expr: { $lte: ['$window.earliest', '$window.latest'] },
            },
          },
          {
            $group: {
              _id: null,
              denominator: { $sum: 1 },
              onTime: { $sum: { $cond: [{ $lte: ['$deliveredAt', '$window.latest'] }, 1, 0] } },
            },
          },
        ]),
        Trip.aggregate<{
          _id: null;
          trips: number;
          usedW: number;
          capW: number;
          usedV: number;
          capV: number;
          completed: number;
          plannedM: number;
          actualM: number;
        }>([
          { $match: { tenantId, status: { $ne: 'CANCELLED' } } },
          {
            $group: {
              _id: null,
              trips: { $sum: 1 },
              usedW: { $sum: '$loadWeightG' },
              capW: { $sum: '$capacityWeightG' },
              usedV: { $sum: '$loadVolumeCm3' },
              capV: { $sum: '$capacityVolumeCm3' },
              completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
              plannedM: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, '$plannedDistanceM', 0] } },
              actualM: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, '$actualDistanceM', 0] } },
            },
          },
        ]),
        Inventory.aggregate<{ _id: unknown; onHand: number; reserved: number }>([
          { $match: { tenantId } },
          { $group: { _id: '$warehouseId', onHand: { $sum: '$onHand' }, reserved: { $sum: '$reserved' } } },
        ]),
        Warehouse.find({ tenantId }, { name: 1 }).lean(),
        Trip.aggregate<{ _id: null; n: number }>([
          { $match: { tenantId } },
          { $unwind: '$stops' },
          { $match: { 'stops.status': 'FAILED' } },
          { $count: 'n' },
        ]),
        Plan.aggregate<{ _id: string; n: number }>([
          { $match: { tenantId, status: { $in: ['STALE', 'FAILED'] } } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]),
        Plan.findOne(
          { tenantId, status: { $in: ['CANDIDATE', 'APPROVED', 'DISPATCHED', 'COMPLETED'] } },
          { unserved: 1 },
        )
          .sort({ createdAt: -1 })
          .lean(),
      ]);

    const byStatus: Record<string, number> = Object.fromEntries(Object.values(OrderStatus).map((s) => [s, 0]));
    for (const s of statusAgg) byStatus[s._id] = s.n;
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const open = ['DRAFT', 'PENDING', 'RESERVED', 'PLANNED', 'DISPATCHED'].reduce((a, s) => a + (byStatus[s] ?? 0), 0);
    const onTime = onTimeAgg[0];
    const trips = tripAgg[0];
    const names = new Map(warehouses.map((w) => [String(w._id), w.name]));
    const plans = Object.fromEntries(planAgg.map((p) => [p._id, p.n]));
    const ratio = (num: number, den: number) => (den > 0 ? num / den : null);

    return {
      generatedAt: new Date().toISOString(),
      orders: {
        byStatus,
        total,
        open,
        delivered: byStatus.DELIVERED ?? 0,
        failed: byStatus.FAILED ?? 0,
        cancelled: byStatus.CANCELLED ?? 0,
        unservedInLatestPlan: latestPlan ? ((latestPlan.unserved as unknown[]) ?? []).length : null,
      },
      onTimeRate: onTime ? ratio(onTime.onTime, onTime.denominator) : null,
      onTimeDenominator: onTime?.denominator ?? 0,
      distance: {
        plannedM: trips && trips.completed > 0 ? trips.plannedM : null,
        actualM: trips && trips.completed > 0 ? trips.actualM : null,
        completedTrips: trips?.completed ?? 0,
      },
      utilization: {
        weight: trips ? ratio(trips.usedW, trips.capW) : null,
        volume: trips ? ratio(trips.usedV, trips.capV) : null,
        trips: trips?.trips ?? 0,
      },
      stock: stockAgg.map((s) => ({
        warehouseId: String(s._id),
        name: names.get(String(s._id)) ?? 'unknown',
        onHand: s.onHand,
        reserved: s.reserved,
        available: s.onHand - s.reserved,
      })),
      exceptions: {
        failedStops: failedStopsAgg[0]?.n ?? 0,
        failedOrders: byStatus.FAILED ?? 0,
        stalePlans: plans.STALE ?? 0,
        failedPlans: plans.FAILED ?? 0,
      },
    };
  }
}
