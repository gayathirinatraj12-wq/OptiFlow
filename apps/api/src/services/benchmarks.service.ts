import { createHash } from 'node:crypto';
import { ALGORITHM_VERSION, type BenchmarkReport } from '@optiflow/algorithms';
import type { CreateBenchmarkRequest } from '@optiflow/contracts';
import { BenchmarkRun } from '../db/models.js';
import { ErrorCode } from '@optiflow/contracts';
import { AppError, notFound } from '../errors.js';
import type { Actor } from '../http/context.js';
import type { JobQueue } from '../queue.js';
import { executeBenchmark, type BenchmarkJobInput } from './benchmark-exec.js';
import { oid, paginate, recordAudit, requireObjectId, serialize } from './common.js';

export { benchmarkEnvironment, executeBenchmark, type BenchmarkJobInput } from './benchmark-exec.js';

export type BenchmarkExecutor = (input: BenchmarkJobInput) => Promise<BenchmarkReport>;
export const inlineBenchmarkExecutor: BenchmarkExecutor = async (input) => executeBenchmark(input);

/** FR-17 algorithm laboratory. Only measured values are stored; failures are stored as such. */
export class BenchmarksService {
  constructor(
    private readonly queue: () => JobQueue,
    private readonly maxActivePerTenant: number,
  ) {}

  async create(actor: Actor, req: CreateBenchmarkRequest) {
    // Per-tenant fairness: the benchmark queue is shared, so one tenant cannot fill it.
    const active = await BenchmarkRun.countDocuments({
      tenantId: oid(actor.tenantId),
      status: { $in: ['QUEUED', 'RUNNING'] },
    });
    if (active >= this.maxActivePerTenant) {
      throw new AppError(ErrorCode.RATE_LIMITED, 'Too many benchmarks are already queued or running', {
        active,
        max: this.maxActivePerTenant,
      });
    }
    const datasetHash = createHash('sha256')
      .update(JSON.stringify({ family: req.family, size: req.size, seed: req.seed, generator: ALGORITHM_VERSION }))
      .digest('hex')
      .slice(0, 16);
    const run = await BenchmarkRun.create({
      tenantId: oid(actor.tenantId),
      datasetHash,
      seed: req.seed,
      family: req.family,
      algorithms: req.algorithms,
      config: { size: req.size, trials: req.trials, warmup: req.warmup, timeoutMs: req.timeoutMs },
      status: 'QUEUED',
      createdBy: oid(actor.userId!),
    });
    await recordAudit(null, actor, 'benchmark.created', 'benchmark', run._id, { family: req.family });
    await this.queue().enqueueBenchmark(String(run._id));
    return serialize(run.toObject());
  }

  async get(actor: Actor, id: string) {
    const run = await BenchmarkRun.findOne({ _id: requireObjectId(id), tenantId: oid(actor.tenantId) }).lean();
    if (!run) throw notFound('Benchmark');
    return serialize(run);
  }

  list(actor: Actor, page: { limit: number; cursor?: string }) {
    return paginate(BenchmarkRun as never, { tenantId: oid(actor.tenantId) }, page);
  }

  async runJob(runId: string, executor: BenchmarkExecutor): Promise<void> {
    const run = await BenchmarkRun.findOneAndUpdate(
      { _id: requireObjectId(runId), status: 'QUEUED' },
      { $set: { status: 'RUNNING' } },
      { new: true },
    ).lean();
    if (!run) return;
    const cfg = run.config as { size: number; trials: number; warmup: number; timeoutMs: number };
    try {
      const report = await executor({
        family: run.family,
        algorithms: run.algorithms,
        size: cfg.size,
        seed: run.seed,
        trials: cfg.trials,
        warmup: cfg.warmup,
        timeoutMs: cfg.timeoutMs,
      });
      const timedOut = report.results.some((r) => r.status === 'TIMEOUT');
      await BenchmarkRun.updateOne(
        { _id: run._id },
        { $set: { status: timedOut ? 'TIMEOUT' : 'COMPLETED', report } },
      );
    } catch (err) {
      // A hard kill (thread terminated at the deadline) records TIMEOUT with no metrics (AC-23).
      const message = err instanceof Error ? err.message : String(err);
      const timeout = /timeout/i.test(message);
      await BenchmarkRun.updateOne(
        { _id: run._id },
        { $set: { status: timeout ? 'TIMEOUT' : 'FAILED', error: message, report: null } },
      );
    }
  }
}
