import { parentPort, workerData } from 'node:worker_threads';
import { executeBenchmark, solvePlan } from '@optiflow/api/compute';

/**
 * Worker-thread entry: runs one CPU-bound task off the worker's event loop and posts the
 * result back. Imports only pure compute modules (no database or network clients).
 */
type Task = { kind: 'plan'; input: Parameters<typeof solvePlan>[0] } | { kind: 'benchmark'; input: Parameters<typeof executeBenchmark>[0] };

const task = workerData as Task;
try {
  const result = task.kind === 'plan' ? solvePlan(task.input) : executeBenchmark(task.input);
  parentPort!.postMessage({ ok: true, result });
} catch (err) {
  parentPort!.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
}
