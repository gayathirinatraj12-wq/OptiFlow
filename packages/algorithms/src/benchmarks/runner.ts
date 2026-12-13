import { ALGORITHM_VERSION } from '../contract.js';

/**
 * Benchmark runner (PRD FR-17). Pure: the caller supplies environment details and an optional
 * heap probe, so this module performs no I/O. Results are only ever measured values; a timeout
 * or error is recorded as such, never filled in (AC-23).
 */
export interface TrialOutput {
  objective?: number;
  feasible?: boolean;
  counters?: Record<string, number>;
}

export interface BenchmarkCase {
  algorithm: string;
  /** Runs one trial on the shared, pre-generated input. */
  run: () => TrialOutput;
}

export interface BenchmarkConfig {
  seed: number;
  trials: number;
  warmup: number;
  timeoutMs: number;
  inputSize: number;
  family: string;
}

export interface BenchmarkEnvironment {
  runtime: string;
  platform: string;
  arch: string;
  cpu: string;
  cores: number;
  totalMemoryBytes: number;
}

export interface RuntimeStats {
  medianMs: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
}

export interface BenchmarkMeasurement {
  algorithm: string;
  status: 'COMPLETED' | 'TIMEOUT' | 'ERROR';
  trialsCompleted: number;
  /** Null when no trial completed. */
  runtime: RuntimeStats | null;
  /** Largest heap growth observed during a trial; null when no probe is available. */
  peakHeapDeltaBytes: number | null;
  objective: number | null;
  feasible: boolean | null;
  counters: Record<string, number>;
  error?: string;
}

export interface BenchmarkReport {
  config: BenchmarkConfig;
  environment: BenchmarkEnvironment;
  algorithmVersion: string;
  startedAt: string;
  results: BenchmarkMeasurement[];
}

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) throw new RangeError('percentile of empty data');
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

export function runtimeStats(samples: readonly number[]): RuntimeStats | null {
  if (samples.length === 0) return null;
  const s = [...samples].sort((a, b) => a - b);
  return { medianMs: percentile(s, 50), p95Ms: percentile(s, 95), minMs: s[0]!, maxMs: s[s.length - 1]! };
}

export function runBenchmark(
  cases: readonly BenchmarkCase[],
  config: BenchmarkConfig,
  environment: BenchmarkEnvironment,
  options: { heapUsed?: () => number; now?: () => number; algorithmVersion?: string } = {},
): BenchmarkReport {
  const now = options.now ?? (() => performance.now());
  const results: BenchmarkMeasurement[] = [];
  for (const c of cases) {
    const samples: number[] = [];
    let peak: number | null = options.heapUsed ? 0 : null;
    let last: TrialOutput = {};
    let status: BenchmarkMeasurement['status'] = 'COMPLETED';
    let error: string | undefined;
    const started = now();
    try {
      for (let w = 0; w < config.warmup; w++) {
        c.run();
        if (now() - started > config.timeoutMs) {
          status = 'TIMEOUT';
          break;
        }
      }
      for (let t = 0; t < config.trials && status === 'COMPLETED'; t++) {
        const heapBefore = options.heapUsed?.();
        const t0 = now();
        last = c.run();
        const elapsed = now() - t0;
        samples.push(elapsed);
        if (options.heapUsed && heapBefore !== undefined) {
          peak = Math.max(peak ?? 0, options.heapUsed() - heapBefore);
        }
        if (now() - started > config.timeoutMs && t + 1 < config.trials) status = 'TIMEOUT';
      }
    } catch (e) {
      status = 'ERROR';
      error = e instanceof Error ? e.message : String(e);
    }
    results.push({
      algorithm: c.algorithm,
      status,
      trialsCompleted: samples.length,
      runtime: runtimeStats(samples),
      peakHeapDeltaBytes: samples.length > 0 ? peak : null,
      objective: samples.length > 0 ? (last.objective ?? null) : null,
      feasible: samples.length > 0 ? (last.feasible ?? null) : null,
      counters: last.counters ?? {},
      ...(error ? { error } : {}),
    });
  }
  return {
    config,
    environment,
    algorithmVersion: options.algorithmVersion ?? ALGORITHM_VERSION,
    startedAt: new Date().toISOString(),
    results,
  };
}
