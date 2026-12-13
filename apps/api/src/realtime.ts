import type { Server as HttpServer } from 'node:http';
import { rooms, type EventEnvelope } from '@optiflow/contracts';
import jwt from 'jsonwebtoken';
import type { Logger } from 'pino';
import { Server } from 'socket.io';
import { OutboxEvent } from './db/models.js';

/**
 * Socket.IO server (PRD §10). Clients authenticate with their access token in the handshake;
 * staff join their tenant's staff room, drivers only their personal room. Events are hints:
 * clients refetch authoritative state after reconnecting.
 */
export function attachRealtime(server: HttpServer, opts: { secret: string; corsOrigins: string[]; logger: Logger }) {
  const io = new Server(server, {
    path: '/socket.io',
    cors: { origin: opts.corsOrigins, credentials: true },
  });
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error('unauthenticated'));
      const claims = jwt.verify(token, opts.secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      if (
        typeof claims.sub !== 'string' ||
        typeof claims.tid !== 'string' ||
        typeof claims.role !== 'string' ||
        typeof claims.exp !== 'number'
      ) {
        return next(new Error('unauthenticated'));
      }
      socket.data.user = { id: claims.sub, tenantId: claims.tid, role: claims.role };
      // Authorisation is re-established on every reconnect: close the socket when the access
      // token expires so a revoked or downgraded user stops receiving events.
      const ttl = claims.exp * 1000 - Date.now();
      const timer = setTimeout(() => socket.disconnect(true), Math.max(0, ttl));
      timer.unref();
      socket.once('disconnect', () => clearTimeout(timer));
      next();
    } catch {
      next(new Error('unauthenticated'));
    }
  });
  io.on('connection', (socket) => {
    const u = socket.data.user as { id: string; tenantId: string; role: string };
    void socket.join(u.role === 'DRIVER' ? rooms.user(u.id) : rooms.staff(u.tenantId));
  });

  /** Routes an outbox event to the rooms allowed to see it. */
  const emit = (event: EventEnvelope) => {
    io.to(rooms.staff(event.tenantId)).emit(event.type, event);
    const driverId = (event.data as { driverId?: string | null } | undefined)?.driverId;
    if (event.type === 'trip.updated' && driverId) io.to(rooms.user(driverId)).emit(event.type, event);
  };
  return { io, emit };
}

export type Deliver = (event: EventEnvelope) => Promise<void> | void;

/**
 * Transactional-outbox relay: delivers PENDING events in creation order. Failed deliveries
 * are retried on later polls; after `maxAttempts` they are parked as DEAD (dead-letter).
 */
export async function relayOutbox(deliver: Deliver, opts: { batch?: number; maxAttempts?: number } = {}) {
  const batch = await OutboxEvent.find({ deliveryStatus: 'PENDING' })
    .sort({ createdAt: 1 })
    .limit(opts.batch ?? 200)
    .lean();
  let delivered = 0;
  for (const e of batch) {
    const envelope: EventEnvelope = {
      eventId: String(e._id),
      type: e.eventType as EventEnvelope['type'],
      tenantId: String(e.tenantId),
      entityId: String(e.entityId),
      version: e.entityVersion,
      timestamp: (e.createdAt ?? new Date()).toISOString(),
      data: e.payload ?? {},
    };
    try {
      await deliver(envelope);
      await OutboxEvent.updateOne({ _id: e._id }, { deliveryStatus: 'DELIVERED', deliveredAt: new Date() });
      delivered++;
    } catch (err) {
      const attempts = (e.attempts ?? 0) + 1;
      await OutboxEvent.updateOne(
        { _id: e._id },
        {
          attempts,
          lastError: err instanceof Error ? err.message : String(err),
          deliveryStatus: attempts >= (opts.maxAttempts ?? 10) ? 'DEAD' : 'PENDING',
        },
      );
    }
  }
  return delivered;
}
