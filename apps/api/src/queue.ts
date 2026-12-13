import { Queue } from 'bullmq';
import type { Logger } from 'pino';

export const QUEUES = {
  plan: 'optiflow-plan',
  benchmark: 'optiflow-benchmark',
  simulation: 'optiflow-simulation',
} as const;

export interface SimulationJob {
  tripId: string;
  tenantId: string;
  /** Wall-clock milliseconds between simulated events (0 = as fast as possible). */
  stepDelayMs: number;
}

/** Abstraction over the job queue so the API, worker and tests share one contract. */
export interface JobQueue {
  enqueuePlan(planId: string): Promise<void>;
  enqueueBenchmark(runId: string): Promise<void>;
  enqueueSimulation(job: SimulationJob): Promise<void>;
  close(): Promise<void>;
}

export interface JobHandlers {
  plan: (planId: string) => Promise<void>;
  benchmark: (runId: string) => Promise<void>;
  simulation: (job: SimulationJob) => Promise<void>;
}

/**
 * BullMQ-backed queue (Redis). Job ids equal entity ids, so enqueueing the same plan twice
 * is a no-op; failed jobs retry with exponential backoff and are then kept for inspection
 * (dead-letter by status).
 */
export class BullJobQueue implements JobQueue {
  private readonly queues: Record<keyof typeof QUEUES, Queue>;

  constructor(redisUrl: string) {
    const connection = { url: redisUrl };
    const defaultJobOptions = {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: 1_000,
      removeOnFail: false,
    };
    this.queues = {
      plan: new Queue(QUEUES.plan, { connection, defaultJobOptions }),
      benchmark: new Queue(QUEUES.benchmark, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 1 } }),
      simulation: new Queue(QUEUES.simulation, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 1 } }),
    };
  }

  async enqueuePlan(planId: string) {
    await this.queues.plan.add('plan', { planId }, { jobId: planId });
  }
  async enqueueBenchmark(runId: string) {
    await this.queues.benchmark.add('benchmark', { runId }, { jobId: runId });
  }
  async enqueueSimulation(job: SimulationJob) {
    await this.queues.simulation.add('simulation', job, { jobId: `${job.tripId}-${Date.now()}` });
  }
  async close() {
    await Promise.all(Object.values(this.queues).map((q) => q.close()));
  }
}

/**
 * In-process queue for tests and single-process demos: jobs run on the next tick, failures
 * are logged (the job records its own failure state in MongoDB).
 */
export class InlineJobQueue implements JobQueue {
  private handlers: JobHandlers | null = null;
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly logger?: Logger) {}

  bind(handlers: JobHandlers) {
    this.handlers = handlers;
  }

  private run(fn: (h: JobHandlers) => Promise<void>) {
    const h = this.handlers;
    if (!h) throw new Error('InlineJobQueue has no handlers bound');
    const p = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => fn(h))
      .catch((err) => this.logger?.error({ err }, 'inline job failed'))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
    return Promise.resolve();
  }

  enqueuePlan(planId: string) {
    return this.run((h) => h.plan(planId));
  }
  enqueueBenchmark(runId: string) {
    return this.run((h) => h.benchmark(runId));
  }
  enqueueSimulation(job: SimulationJob) {
    return this.run((h) => h.simulation(job));
  }
  /** Resolves once every job started so far has finished (tests). */
  async drain() {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }
  async close() {
    await this.drain();
  }
}
