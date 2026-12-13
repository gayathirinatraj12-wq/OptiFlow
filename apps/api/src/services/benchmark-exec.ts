import { cpus, totalmem } from 'node:os';
import {
  ALGORITHM_VERSION,
  buildBenchmarkCases,
  runBenchmark,
  type BenchmarkEnvironment,
  type BenchmarkReport,
} from '@optiflow/algorithms';

/** Pure benchmark execution (no database access) so it can run inside a worker thread. */
export interface BenchmarkJobInput {
  family: string;
  algorithms: string[];
  size: number;
  seed: number;
  trials: number;
  warmup: number;
  timeoutMs: number;
}

export function benchmarkEnvironment(): BenchmarkEnvironment {
  const cpu = cpus();
  return {
    runtime: `node ${process.version}`,
    platform: process.platform,
    arch: process.arch,
    cpu: cpu[0]?.model ?? 'unknown',
    cores: cpu.length,
    totalMemoryBytes: totalmem(),
  };
}

export function executeBenchmark(input: BenchmarkJobInput): BenchmarkReport {
  const cases = buildBenchmarkCases(input.family, input.algorithms, input.size, input.seed);
  return runBenchmark(
    cases,
    {
      family: input.family,
      seed: input.seed,
      trials: input.trials,
      warmup: input.warmup,
      timeoutMs: input.timeoutMs,
      inputSize: input.size,
    },
    benchmarkEnvironment(),
    { heapUsed: () => process.memoryUsage().heapUsed, algorithmVersion: ALGORITHM_VERSION },
  );
}
