import { describe, expect, it } from 'vitest';
import { buildBenchmarkCases } from './cases.js';
import { percentile, runBenchmark, type BenchmarkConfig } from './runner.js';

const env = { runtime: 'node test', platform: 'test', arch: 'x64', cpu: 'test', cores: 1, totalMemoryBytes: 1 };

describe('benchmark runner (FR-17)', () => {
  it('computes nearest-rank percentiles', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });

  it('AC-22: reports carry seed, environment and algorithm version', () => {
    const config: BenchmarkConfig = { family: 'assignment', seed: 7, trials: 3, warmup: 1, timeoutMs: 10_000, inputSize: 20 };
    const report = runBenchmark(buildBenchmarkCases('assignment', ['hungarian', 'greedy'], 20, 7), config, env);
    expect(report.config.seed).toBe(7);
    expect(report.environment.runtime).toBe('node test');
    expect(report.algorithmVersion).toMatch(/\d+\.\d+\.\d+/);
    for (const r of report.results) {
      expect(r.status).toBe('COMPLETED');
      expect(r.trialsCompleted).toBe(3);
      expect(r.runtime!.p95Ms).toBeGreaterThanOrEqual(r.runtime!.medianMs);
    }
    const [h, g] = report.results;
    expect(h!.objective!).toBeLessThanOrEqual(g!.objective!);
  });

  it('AC-23: a timeout is recorded without inventing metrics', () => {
    let clock = 0;
    const report = runBenchmark(
      [{ algorithm: 'slow', run: () => { clock += 1000; return { objective: 1 }; } }],
      { family: 'x', seed: 1, trials: 5, warmup: 0, timeoutMs: 1500, inputSize: 1 },
      env,
      { now: () => clock },
    );
    const r = report.results[0]!;
    expect(r.status).toBe('TIMEOUT');
    expect(r.trialsCompleted).toBe(2);
    expect(report.results[0]!.runtime!.medianMs).toBe(1000);

    const none = runBenchmark(
      [{ algorithm: 'slow-warmup', run: () => { clock += 5000; return {}; } }],
      { family: 'x', seed: 1, trials: 5, warmup: 1, timeoutMs: 100, inputSize: 1 },
      env,
      { now: () => clock },
    ).results[0]!;
    expect(none.status).toBe('TIMEOUT');
    expect(none.trialsCompleted).toBe(0);
    expect(none.runtime).toBeNull();
    expect(none.objective).toBeNull();
  });

  it('records errors (e.g. Held–Karp above its limit) instead of results', () => {
    const report = runBenchmark(
      buildBenchmarkCases('routing', ['held-karp', 'nearest-neighbor+2opt'], 20, 1),
      { family: 'routing', seed: 1, trials: 1, warmup: 0, timeoutMs: 10_000, inputSize: 20 },
      env,
    );
    expect(report.results[0]!.status).toBe('ERROR');
    expect(report.results[0]!.runtime).toBeNull();
    expect(report.results[1]!.status).toBe('COMPLETED');
  });

  it('builds every family', () => {
    for (const [family, algs] of [
      ['shortest-path', ['dijkstra', 'astar']],
      ['knapsack', ['knapsack-dp', 'greedy-ratio']],
      ['string-search', ['kmp', 'rabin-karp', 'naive']],
    ] as const) {
      const cases = buildBenchmarkCases(family, algs, 50, 3);
      const objectives = cases.map((c) => c.run().objective);
      if (family !== 'knapsack') expect(new Set(objectives).size).toBe(1);
    }
  });
});
