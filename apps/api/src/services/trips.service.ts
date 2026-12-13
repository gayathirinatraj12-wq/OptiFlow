import {
  assertTransition,
  stopTransitions,
  tripTransitions,
  type StopStatus,
  type TripEventRequest,
  type TripStatus,
} from '@optiflow/contracts';
import type { ClientSession, Types } from 'mongoose';
import { inTransaction } from '../db/connection.js';
import { Order, Plan, TrackingEvent, Trip, Vehicle } from '../db/models.js';
import { businessRule, invalidTransition, notFound, staleVersion } from '../errors.js';
import { systemActor, type Actor } from '../http/context.js';
import { enqueueEvent, oid, paginate, recordAudit, requireObjectId, serialize } from './common.js';
import type { GraphService } from './graph.service.js';

type TripDoc = NonNullable<Awaited<ReturnType<typeof loadTrip>>>;

async function loadTrip(session: ClientSession | null, tenantId: Types.ObjectId, id: Types.ObjectId) {
  const q = Trip.findOne({ _id: id, tenantId });
  return (session ? q.session(session) : q).lean();
}

/** Drivers may only see and act on their own trips; other trips look non-existent (AC-19). */
function assertCanAccess(actor: Actor, trip: { driverId?: Types.ObjectId | null }) {
  if (actor.role === 'DRIVER' && String(trip.driverId ?? '') !== actor.userId) throw notFound('Trip');
}

export class TripsService {
  constructor(private readonly graphs: GraphService) {}

  async list(actor: Actor, page: { limit: number; cursor?: string; planId?: string; status?: string }) {
    return paginate(
      Trip as never,
      {
        tenantId: oid(actor.tenantId),
        ...(actor.role === 'DRIVER' ? { driverId: oid(actor.userId!) } : {}),
        ...(page.planId ? { planId: requireObjectId(page.planId, 'planId') } : {}),
        ...(page.status ? { status: page.status } : {}),
      },
      page,
    );
  }

  async get(actor: Actor, id: string) {
    const trip = await loadTrip(null, oid(actor.tenantId), requireObjectId(id));
    if (!trip) throw notFound('Trip');
    assertCanAccess(actor, trip);
    return serialize(trip);
  }

  /**
   * Records a driver (or simulator) event (FR-13). Events with a sequence at or below the last
   * accepted one are ignored, so retries and out-of-order deliveries are harmless.
   */
  async recordEvent(actor: Actor, tripId: string, ev: TripEventRequest) {
    const tenantId = oid(actor.tenantId);
    const _id = requireObjectId(tripId);
    return inTransaction(async (session) => {
      const trip = await loadTrip(session, tenantId, _id);
      if (!trip) throw notFound('Trip');
      assertCanAccess(actor, trip);
      // Out-of-order POSITION reports are stale and dropped. State-changing events are kept
      // even when delivered late (an offline phone may upload COMPLETE after a newer
      // position); the trip/stop state machines reject anything invalid, and an exact
      // duplicate sequence is caught by the unique (tripId, sequence) index.
      if (ev.type === 'POSITION' && ev.sequence <= trip.lastSequence) {
        return { ignored: true as const, reason: 'stale-sequence', trip: serialize(trip) };
      }
      if (await TrackingEvent.exists({ tripId: _id, sequence: ev.sequence }).session(session)) {
        return { ignored: true as const, reason: 'duplicate-sequence', trip: serialize(trip) };
      }
      const set: Record<string, unknown> = { lastSequence: Math.max(trip.lastSequence, ev.sequence) };
      let status = trip.status as TripStatus;
      const move = (to: TripStatus) => {
        assertTransition('trip', tripTransitions, status, to);
        status = to;
        set.status = to;
      };
      const stops = trip.stops.map((s) => ({ ...s }));
      let touchedStop: (typeof stops)[number] | undefined;

      switch (ev.type) {
        case 'ACKNOWLEDGE':
          move('ACKNOWLEDGED');
          break;
        case 'START': {
          move('IN_PROGRESS');
          const v = await Vehicle.updateOne(
            { _id: trip.vehicleId, status: 'ASSIGNED' },
            { $set: { status: 'IN_TRANSIT' }, $inc: { version: 1 } },
            { session },
          );
          if (v.modifiedCount !== 1) throw businessRule('Vehicle is not in ASSIGNED state');
          break;
        }
        case 'POSITION':
          if (status !== 'IN_PROGRESS') throw invalidTransition('Positions are accepted only for trips in progress');
          set.position = ev.location;
          if (trip.position && ev.location) {
            set.actualDistanceM = trip.actualDistanceM + haversine(trip.position, ev.location);
          }
          break;
        case 'ARRIVE':
        case 'COMPLETE':
        case 'FAIL': {
          if (status !== 'IN_PROGRESS') throw invalidTransition('Stop events need a trip in progress');
          const stop = stops.find((s) => String(s._id) === ev.stopId);
          if (!stop) throw notFound('Stop');
          const target: StopStatus = ev.type === 'ARRIVE' ? 'ARRIVED' : ev.type === 'COMPLETE' ? 'COMPLETED' : 'FAILED';
          assertTransition('stop', stopTransitions, stop.status as StopStatus, target);
          stop.status = target;
          if (ev.type === 'ARRIVE') stop.actualArrival = ev.observedAt;
          else stop.actualDeparture = ev.observedAt;
          if (ev.type === 'FAIL') stop.failureReason = ev.reason ?? 'unspecified';
          touchedStop = stop;
          break;
        }
      }

      if (touchedStop && touchedStop.status !== 'ARRIVED') {
        await this.finishStop(session, actor, tenantId, touchedStop, ev);
        this.updateEtas(trip, stops, ev.observedAt);
      }
      set.stops = stops;
      if (status === 'IN_PROGRESS' && stops.every((s) => s.status === 'COMPLETED' || s.status === 'FAILED')) {
        move('COMPLETED');
        await Vehicle.updateOne(
          { _id: trip.vehicleId, status: 'IN_TRANSIT' },
          { $set: { status: 'AVAILABLE' }, $inc: { version: 1 } },
          { session },
        );
      }

      const updated = await Trip.findOneAndUpdate(
        { _id, version: trip.version },
        { $set: set, $inc: { version: 1 } },
        { new: true, session },
      ).lean();
      if (!updated) throw staleVersion('Trip');
      await TrackingEvent.create(
        [
          {
            tenantId,
            tripId: _id,
            sequence: ev.sequence,
            type: ev.type,
            stopId: ev.stopId ? oid(ev.stopId) : null,
            location: ev.location ?? null,
            observedAt: ev.observedAt,
            actorId: actor.userId ? oid(actor.userId) : null,
            reason: ev.reason,
          },
        ],
        { session },
      );
      if (ev.type !== 'POSITION') {
        await recordAudit(session, actor, `trip.${ev.type.toLowerCase()}`, 'trip', _id, {
          sequence: ev.sequence,
          stopId: ev.stopId,
        });
      }
      await enqueueEvent(session, actor.tenantId, 'trip.updated', _id, updated.version, {
        status: updated.status,
        driverId: updated.driverId ? String(updated.driverId) : null,
        ...(ev.location ? { position: ev.location } : {}),
        ...(touchedStop ? { stopId: String(touchedStop._id), stopStatus: touchedStop.status } : {}),
      });
      if (updated.status === 'COMPLETED') await this.maybeCompletePlan(session, actor, updated.planId);
      return { ignored: false as const, trip: serialize(updated) };
    });
  }

  private async finishStop(
    session: ClientSession,
    actor: Actor,
    tenantId: Types.ObjectId,
    stop: { orderId: Types.ObjectId; status?: string | null; actualArrival?: Date | null },
    ev: TripEventRequest,
  ) {
    const delivered = stop.status === 'COMPLETED';
    const order = await Order.findOneAndUpdate(
      { _id: stop.orderId, tenantId, status: 'DISPATCHED' },
      {
        $set: delivered
          ? { status: 'DELIVERED', deliveredAt: stop.actualArrival ?? ev.observedAt }
          : { status: 'FAILED' },
        $inc: { version: 1 },
      },
      { new: true, session },
    ).lean();
    if (order) {
      await recordAudit(session, actor, delivered ? 'order.delivered' : 'order.failed', 'order', order._id, {
        reason: ev.reason,
      });
    }
  }

  /** ETA = last actual departure + remaining planned leg travel and service durations. */
  private updateEtas(
    trip: TripDoc,
    stops: {
      status?: string | null;
      eta?: Date | null;
      plannedArrival: Date;
      plannedServiceStart: Date;
      plannedDeparture: Date;
    }[],
    from: Date,
  ) {
    const legs = trip.legs as { durationSec: number }[];
    let t = from.getTime();
    let started = false;
    for (let k = 0; k < stops.length; k++) {
      const s = stops[k]!;
      if (s.status === 'COMPLETED' || s.status === 'FAILED') {
        started = true;
        continue;
      }
      if (!started) continue;
      // arrival = previous departure + leg travel; service starts no earlier than planned
      // (window opening); departure = service start + service duration. A planned wait is
      // absorbed when running late instead of being added again.
      t += (legs[k]?.durationSec ?? 0) * 1000;
      s.eta = new Date(t);
      const serviceMs = s.plannedDeparture.getTime() - s.plannedServiceStart.getTime();
      t = Math.max(t, s.plannedServiceStart.getTime()) + serviceMs;
    }
  }

  private async maybeCompletePlan(session: ClientSession, actor: Actor, planId: Types.ObjectId) {
    const open = await Trip.countDocuments({ planId, status: { $nin: ['COMPLETED', 'CANCELLED'] } }).session(session);
    if (open > 0) return;
    const plan = await Plan.findOneAndUpdate(
      { _id: planId, status: 'DISPATCHED' },
      { $set: { status: 'COMPLETED', completedAt: new Date() }, $inc: { version: 1 } },
      { new: true, session },
    ).lean();
    if (plan) await recordAudit(session, actor, 'plan.completed', 'plan', planId);
  }

  /**
   * MVP tracking simulation (FR-13): replays the planned route, emitting timestamped positions
   * along every leg's nodes and arrive/complete events at each stop. Uses the same event
   * path as drivers, so every rule (sequence, transitions, stock, audit) is exercised.
   */
  async simulateTrip(tenantId: string, tripId: string, stepDelayMs = 0, failStopIndexes: number[] = []) {
    const actor = systemActor(tenantId);
    const trip = await loadTrip(null, oid(tenantId), requireObjectId(tripId));
    if (!trip) throw notFound('Trip');
    const loaded = await this.graphs.loadActive(tenantId).catch(() => null);
    const coord = (nodeId: string) => {
      const i = loaded?.graph.indexOf(nodeId);
      return i === undefined || !loaded ? undefined : { lat: loaded.graph.lat[i]!, lng: loaded.graph.lng[i]! };
    };
    let seq = trip.lastSequence + 1;
    let clock = trip.plannedStart.getTime();
    const sleep = () => (stepDelayMs > 0 ? new Promise((r) => setTimeout(r, stepDelayMs)) : Promise.resolve());
    const send = async (e: Omit<TripEventRequest, 'sequence' | 'observedAt'>) => {
      await this.recordEvent(actor, tripId, { ...e, sequence: seq++, observedAt: new Date(clock) } as TripEventRequest);
      await sleep();
    };
    if (trip.status === 'DISPATCHED') await send({ type: 'ACKNOWLEDGE' });
    const current = await loadTrip(null, oid(tenantId), trip._id);
    if (current!.status === 'ACKNOWLEDGED') await send({ type: 'START' });
    const legs = trip.legs as { nodes: string[]; durationSec: number }[];
    for (let k = 0; k < trip.stops.length; k++) {
      const stop = trip.stops[k]!;
      if (stop.status !== 'PENDING') continue;
      const leg = legs[k];
      const nodes = leg?.nodes ?? [];
      const step = nodes.length > 1 ? (leg!.durationSec * 1000) / (nodes.length - 1) : 0;
      for (let i = 0; i < nodes.length; i++) {
        const location = coord(nodes[i]!);
        if (location) await send({ type: 'POSITION', location });
        if (i < nodes.length - 1) clock += step;
      }
      clock = Math.max(clock, stop.plannedArrival.getTime());
      await send({ type: 'ARRIVE', stopId: String(stop._id) });
      clock = stop.plannedDeparture.getTime();
      if (failStopIndexes.includes(k)) await send({ type: 'FAIL', stopId: String(stop._id), reason: 'Customer unavailable' });
      else await send({ type: 'COMPLETE', stopId: String(stop._id) });
    }
  }
}

function haversine(a: { lat?: number | null; lng?: number | null }, b: { lat: number; lng: number }) {
  const R = 6_371_008.8;
  const rad = Math.PI / 180;
  const dLat = (b.lat - (a.lat ?? 0)) * rad;
  const dLng = (b.lng - (a.lng ?? 0)) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat ?? 0) * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
