import mongoose, { type ClientSession } from 'mongoose';
import { allModels } from './models.js';

export async function connectMongo(uri: string, dbName?: string): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    ...(dbName ? { dbName } : {}),
    serverSelectionTimeoutMS: 10_000,
    // Transactions need majority writes/reads on the replica set.
    writeConcern: { w: 'majority' },
    readConcern: { level: 'majority' },
  });
  // Indexes are part of correctness (unique keys back idempotency and concurrency guards).
  await Promise.all(allModels.map((m) => m.createCollection().then(() => m.syncIndexes())));
  return mongoose;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

export function isMongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

/**
 * Runs `fn` in a multi-document transaction. `withTransaction` retries the callback on
 * TransientTransactionError (e.g. write conflicts between concurrent reservations), so the
 * callback must be idempotent with respect to its own reads.
 */
export async function inTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
    return result as T;
  } finally {
    await session.endSession();
  }
}
