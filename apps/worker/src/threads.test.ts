import { generateScenario } from '@optiflow/algorithms';
import { describe, expect, it } from 'vitest';
import { runInThread, threadBenchmarkExecutor, threadSolver } from './threads.js';

describe('worker threads', () => {
  it('solves a plan off the main thread with the same contract', async () => {
    const { graphInput, input } = generateScenario({ seed: 1, rows: 6, cols: 6, depots: 1, vehiclesPerDepot: 2, orders: 10 });
    const out = await threadSolver({
      nodes: graphInput.nodes,
      edges: graphInput.edges,
      depots: [...input.depots],
      vehicles: [...input.vehicles],
      orders: [...input.orders],
      weights: { distance: 1, cost: 0.5, lateness: 0.25 },
      deadlineMs: 5_000,
      seed: 1,
    });
    expect(out.optimized.status).toBe('FEASIBLE');
    expect(out.optimized.violations).toEqual([]);
    expect(out.baseline.solution).not.toBeNull();
  }, 30_000);

  it('runs benchmarks in a thread', async () => {
    const report = await threadBenchmarkExecutor({
      family: 'knapsack',
      algorithms: ['knapsack-dp'],
      size: 50,
      seed: 3,
      trials: 2,
      warmup: 0,
      timeoutMs: 5_000,
    });
    expect(report.results[0]!.status).toBe('COMPLETED');
    expect(report.environment.runtime).toMatch(/^node /);
  }, 30_000);

  it('terminates a thread at the hard limit and reports a timeout', async () => {
    await expect(
      runInThread(
        { kind: 'benchmark', input: { family: 'string-search', algorithms: ['naive'], size: 20_000, seed: 1, trials: 50, warmup: 0, timeoutMs: 600_000 } },
        200,
      ),
    ).rejects.toThrow(/timeout/);
  }, 30_000);
});
