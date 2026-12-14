import {
  BullJobQueue,
  connectMongo,
  createLogger,
  createServices,
  disconnectMongo,
  loadConfig,
  QUEUES,
  relayOutbox,
  type SimulationJob,
} from '@optiflow/api';
import { EVENTS_CHANNEL } from '@optiflow/contracts';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { threadBenchmarkExecutor, threadSolver } from './threads.js';

/**
 * Background worker process (PRD §09): consumes plan, benchmark and simulation jobs, relays
 * the transactional outbox to API socket servers through Redis, and releases expired
 * reservations. Jobs are idempotent (state-guarded), so BullMQ retries are safe.
 */
async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL, { service: 'optiflow-worker' });
  await connectMongo(config.MONGO_URI);
  const services = createServices(config, new BullJobQueue(config.REDIS_URL));
  const connection = { url: config.REDIS_URL };
  const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 2);

  const workers = [
    new Worker<{ planId: string }>(
      QUEUES.plan,
      (job) =>
        services.planning.runPlanJob(job.data.planId, threadSolver, {
          number: job.attemptsMade + 1,
          maxAttempts: job.opts.attempts ?? 1,
        }),
      {
        connection,
        concurrency,
      },
    ),
    new Worker<{ runId: string }>(
      QUEUES.benchmark,
      (job) => services.benchmarks.runJob(job.data.runId, threadBenchmarkExecutor),
      { connection, concurrency: 1 },
    ),
    new Worker<SimulationJob>(
      QUEUES.simulation,
      (job) => services.trips.simulateTrip(job.data.tenantId, job.data.tripId, job.data.stepDelayMs),
      { connection, concurrency: 4 },
    ),
  ];
  for (const w of workers) {
    w.on('failed', (job, err) => logger.error({ queue: w.name, jobId: job?.id, attempts: job?.attemptsMade, err }, 'job failed'));
    w.on('completed', (job) => logger.info({ queue: w.name, jobId: job.id }, 'job completed'));
  }

  const publisher = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  let relaying = false;
  const relay = setInterval(() => {
    if (relaying) return;
    relaying = true;
    relayOutbox(async (event) => {
      await publisher.publish(EVENTS_CHANNEL, JSON.stringify(event));
    })
      .catch((err) => logger.error({ err }, 'outbox relay failed'))
      .finally(() => {
        relaying = false;
      });
  }, 500);
  const expiry = setInterval(() => {
    services.inventory
      .releaseExpired()
      .then((n) => n > 0 && logger.info({ released: n }, 'expired reservations released'))
      .catch((err) => logger.error({ err }, 'reservation expiry failed'));
  }, 30_000);
  logger.info({ concurrency }, 'worker started');

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'worker shutting down');
    clearInterval(relay);
    clearInterval(expiry);
    const force = setTimeout(() => process.exit(1), 30_000);
    force.unref();
    await Promise.all(workers.map((w) => w.close())); // finish in-flight jobs
    await services.queue().close();
    await publisher.quit();
    await disconnectMongo();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal worker error', err);
  process.exit(1);
});
