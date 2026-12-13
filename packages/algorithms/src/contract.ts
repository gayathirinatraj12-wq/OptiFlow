import type { ObjectiveValue, SolveStatus, Violation } from '@optiflow/contracts';

/** Bumped whenever an algorithm's behaviour changes; stored with every plan and benchmark. */
export const ALGORITHM_VERSION = '0.1.0';

export interface SolveOptions {
  /** Seed for any randomised step; results are deterministic for a given seed. */
  seed?: number;
  /** Wall-clock budget in milliseconds, measured from the call. */
  deadlineMs?: number;
  algorithmVersion?: string;
  signal?: AbortSignal;
}

export interface SolveMetrics {
  elapsedMs: number;
  [counter: string]: number;
}

/** PRD §09 algorithm contract. */
export interface SolveResult<T> {
  status: SolveStatus;
  solution: T | null;
  objective: ObjectiveValue | null;
  violations: Violation[];
  metrics: SolveMetrics;
  warnings: string[];
}

export type DeadlineState = 'ok' | 'timeout' | 'cancelled';

/** Cheap cooperative deadline / cancellation check for long-running loops. */
export class Deadline {
  private readonly start = performance.now();
  private readonly limit: number;

  constructor(
    deadlineMs: number | undefined,
    private readonly signal?: AbortSignal,
  ) {
    this.limit = deadlineMs === undefined ? Number.POSITIVE_INFINITY : deadlineMs;
  }

  state(): DeadlineState {
    if (this.signal?.aborted) return 'cancelled';
    if (performance.now() - this.start > this.limit) return 'timeout';
    return 'ok';
  }

  get elapsedMs(): number {
    return performance.now() - this.start;
  }
}

/** Freeze an input object graph so algorithms cannot mutate caller state. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    if (ArrayBuffer.isView(value)) return value; // typed arrays cannot be frozen
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}
