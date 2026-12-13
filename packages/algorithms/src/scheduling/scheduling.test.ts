import { describe, expect, it } from 'vitest';
import { computeSchedule } from './schedule.js';
import { topologicalSort } from './topological-sort.js';

describe('computeSchedule (FR-11)', () => {
  const stop = (earliest: number, latest: number, hard = true, serviceSec = 60) => ({
    earliest,
    latest,
    hard,
    serviceSec,
  });

  it('applies arrival / service-start / departure formulas including waiting', () => {
    const r = computeSchedule({
      startTime: 1000,
      shiftEnd: 10_000,
      stops: [stop(1500, 2000), stop(0, 5000)],
      legSec: [100, 200, 300],
    });
    expect(r.feasible).toBe(true);
    expect(r.timings[0]).toEqual({
      arrival: 1100,
      serviceStart: 1500,
      departure: 1560,
      waitSec: 400,
      lateSec: 0,
    });
    expect(r.timings[1]!.arrival).toBe(1760);
    expect(r.endTime).toBe(1820 + 300);
  });

  it('AC-16: a late arrival violates a hard window', () => {
    const r = computeSchedule({
      startTime: 0,
      shiftEnd: 10_000,
      stops: [stop(0, 50)],
      legSec: [100, 10],
    });
    expect(r.feasible).toBe(false);
    expect(r.violations).toEqual([{ stop: 0, code: 'WINDOW' }]);
  });

  it('soft windows add lateness instead of failing', () => {
    const r = computeSchedule({
      startTime: 0,
      shiftEnd: 10_000,
      stops: [stop(0, 50, false)],
      legSec: [100, 10],
    });
    expect(r.feasible).toBe(true);
    expect(r.latenessSec).toBe(50);
  });

  it('rejects shift overruns and unreachable legs', () => {
    expect(
      computeSchedule({ startTime: 0, shiftEnd: 100, stops: [stop(0, 1000)], legSec: [50, 60] })
        .violations,
    ).toEqual([{ stop: -1, code: 'SHIFT' }]);
    expect(
      computeSchedule({
        startTime: 0,
        shiftEnd: 1000,
        stops: [stop(0, 1000)],
        legSec: [Infinity, 1],
      }).feasible,
    ).toBe(false);
  });
});

describe('topologicalSort', () => {
  it('orders dependencies first and prefers higher priority among ready nodes', () => {
    // 0 → 2, 1 → 2; node 1 has higher priority than node 0.
    const r = topologicalSort([[2], [2], []], (n) => [1, 5, 0][n]!);
    expect(r).toEqual({ ok: true, order: [1, 0, 2] });
  });

  it('AC-15: rejects a cycle and returns its nodes', () => {
    const r = topologicalSort([[1], [2], [1], []]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(new Set(r.cycle)).toEqual(new Set([1, 2]));
      expect(r.cycle[0]).toBe(r.cycle[r.cycle.length - 1]);
      expect(r.order).toEqual([0, 3]);
    }
  });
});
