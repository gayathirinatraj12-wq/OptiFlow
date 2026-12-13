import { Worker } from 'node:worker_threads';
import type { BenchmarkExecutor, PlanSolver } from '@optiflow/api';

/** Resolves the thread entry for both the bundled build (thread.js) and tsx dev (thread.ts). */
function threadEntry(): { url: URL; execArgv: string[] } {
  const dev = import.meta.url.endsWith('.ts');
  return dev
    ? { url: new URL('./thread.ts', import.meta.url), execArgv: ['--import', 'tsx'] }
    : { url: new URL('./thread.js', import.meta.url), execArgv: [] };
}

/**
 * Runs a task in a fresh worker thread with a hard wall-clock limit. The thread is terminated
 * at the limit, so a runaway computation cannot block the process; the caller records the
 * timeout (AC-23) instead of inventing a result.
 */
export function runInThread<T>(task: { kind: 'plan' | 'benchmark'; input: unknown }, hardLimitMs: number): Promise<T> {
  const { url, execArgv } = threadEntry();
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(url, { workerData: task, execArgv, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error(`timeout: ${task.kind} exceeded ${hardLimitMs} ms`));
    }, hardLimitMs);
    worker.once('message', (msg: { ok: boolean; result?: T; error?: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (msg.ok) resolve(msg.result as T);
      else reject(new Error(msg.error));
    });
    worker.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    worker.once('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`worker thread exited with code ${code}`));
    });
  });
}

/** Planner in a thread; the solver's own deadline applies, plus a grace period before a hard kill. */
export const threadSolver: PlanSolver = (input) => runInThread({ kind: 'plan', input }, input.deadlineMs * 2 + 10_000);

export const threadBenchmarkExecutor: BenchmarkExecutor = (input) =>
  runInThread({ kind: 'benchmark', input }, input.timeoutMs + 5_000);
