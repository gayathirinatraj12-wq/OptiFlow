import { createServer } from 'node:http';
import { EVENTS_CHANNEL, type EventEnvelope } from '@optiflow/contracts';
import { Redis } from 'ioredis';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectMongo, disconnectMongo } from './db/connection.js';
import { createLogger } from './logger.js';
import { BullJobQueue, InlineJobQueue, type JobQueue } from './queue.js';
import { attachRealtime, relayOutbox } from './realtime.js';
import { inlineBenchmarkExecutor } from './services/benchmarks.service.js';
import { createServices } from './services/container.js';
import { inlineSolver } from './services/solver.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  await connectMongo(config.MONGO_URI);
  const services = createServices(config);
  const timers: NodeJS.Timeout[] = [];
  const closers: Array<() => Promise<unknown>> = [];

  let redis: Redis | null = null;
  const readinessChecks: Array<() => boolean> = [];
  if (!config.DISABLE_REDIS) {
    redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    readinessChecks.push(() => redis!.status === 'ready');
  }

  const app = createApp({ services, logger, readinessChecks });
  const server = createServer(app);
  const { emit, io } = attachRealtime(server, { secret: config.JWT_ACCESS_SECRET, corsOrigins: config.CORS_ORIGINS, logger });

  let queue: JobQueue;
  if (redis) {
    // Normal mode: the worker process runs jobs and the outbox relay; events arrive via Redis.
    queue = new BullJobQueue(config.REDIS_URL);
    const sub = redis.duplicate();
    await sub.subscribe(EVENTS_CHANNEL);
    sub.on('message', (_channel, message) => {
      try {
        void emit(JSON.parse(message) as EventEnvelope).catch((err) =>
          logger.error({ err }, 'socket delivery failed'),
        );
      } catch (err) {
        logger.warn({ err }, 'dropping malformed event');
      }
    });
    closers.push(() => sub.quit(), () => redis!.quit());
  } else {
    // Single-process mode (no Redis): run jobs, relay and expiry in-process.
    const inline = new InlineJobQueue(logger);
    inline.bind({
      plan: (id) => services.planning.runPlanJob(id, inlineSolver, { maxAttempts: 1 }),
      benchmark: (id) => services.benchmarks.runJob(id, inlineBenchmarkExecutor),
      simulation: (job) => services.trips.simulateTrip(job.tenantId, job.tripId, job.stepDelayMs),
    });
    queue = inline;
    timers.push(
      setInterval(
        () => void relayOutbox(emit).catch((err) => logger.error({ err }, 'relay failed')),
        500,
      ),
    );
    timers.push(
      setInterval(
        () =>
          void services.inventory
            .releaseExpired()
            .catch((err) => logger.error({ err }, 'expiry failed')),
        30_000,
      ),
    );
    logger.warn('DISABLE_REDIS=true: running jobs in-process (single instance only)');
  }
  services.setQueue(queue);
  closers.unshift(() => queue.close());

  server.listen(config.API_PORT, () => logger.info({ port: config.API_PORT }, 'API listening'));

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    timers.forEach(clearInterval);
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    void io.close();
    server.close(async () => {
      for (const close of closers) await close().catch(() => undefined);
      await disconnectMongo();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal startup error', err);
  process.exit(1);
});
