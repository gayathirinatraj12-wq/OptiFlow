import type { SocketEvent } from '@optiflow/contracts';
import mongoose, { type ClientSession, type FilterQuery, type Model, Types } from 'mongoose';
import { AuditEvent, OutboxEvent } from '../db/models.js';
import { validationError } from '../errors.js';
import type { Actor } from '../http/context.js';

export const oid = (id: string | Types.ObjectId): Types.ObjectId =>
  typeof id === 'string' ? new Types.ObjectId(id) : id;

export function isObjectId(id: unknown): id is string {
  return typeof id === 'string' && mongoose.isValidObjectId(id) && /^[a-f\d]{24}$/i.test(id);
}

export function requireObjectId(id: unknown, what = 'id'): Types.ObjectId {
  if (!isObjectId(id)) throw validationError(`Invalid ${what}`);
  return oid(id);
}

/** Lean document → API shape: `_id` becomes `id`; secrets are never serialised. */
export function serialize<T extends { _id: unknown }>(doc: T): Omit<T, '_id' | 'passwordHash'> & { id: string } {
  const { _id, passwordHash: _ph, ...rest } = doc as T & { passwordHash?: unknown };
  return { id: String(_id), ...(rest as Omit<T, '_id' | 'passwordHash'>) };
}

/** Cursor pagination on `_id` descending (newest first). The cursor is the last id seen. */
export async function paginate<T extends { _id: Types.ObjectId }>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic over every collection
  model: Model<any>,
  filter: FilterQuery<unknown>,
  page: { limit: number; cursor?: string },
  projection?: Record<string, 0 | 1>,
): Promise<{ items: (Omit<T, '_id' | 'passwordHash'> & { id: string })[]; nextCursor: string | null }> {
  const q: FilterQuery<unknown> = { ...filter };
  if (page.cursor) {
    const decoded = Buffer.from(page.cursor, 'base64url').toString('utf8');
    q._id = { $lt: requireObjectId(decoded, 'cursor') };
  }
  const docs = (await model
    .find(q, projection)
    .sort({ _id: -1 })
    .limit(page.limit + 1)
    .lean()) as unknown as T[];
  const hasMore = docs.length > page.limit;
  const items = docs.slice(0, page.limit);
  const last = items[items.length - 1];
  return {
    items: items.map(serialize),
    nextCursor: hasMore && last ? Buffer.from(String(last._id)).toString('base64url') : null,
  };
}

export async function recordAudit(
  session: ClientSession | null,
  actor: Actor,
  eventType: string,
  entityType: string,
  entityId: Types.ObjectId | string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await AuditEvent.create(
    [
      {
        tenantId: oid(actor.tenantId),
        actorId: actor.userId ? oid(actor.userId) : null,
        eventType,
        entityType,
        entityId: oid(entityId),
        payload,
        requestId: actor.requestId ?? null,
      },
    ],
    session ? { session } : {},
  );
}

/** Writes a socket event to the transactional outbox (delivered by the worker). */
export async function enqueueEvent(
  session: ClientSession | null,
  tenantId: string,
  eventType: SocketEvent,
  entityId: Types.ObjectId | string,
  entityVersion: number,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await OutboxEvent.create(
    [{ tenantId: oid(tenantId), eventType, entityId: oid(entityId), entityVersion, payload }],
    session ? { session } : {},
  );
}
