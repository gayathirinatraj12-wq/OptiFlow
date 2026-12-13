import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { firstFitDecreasing } from './first-fit-decreasing.js';
import { discretize, greedyKnapsack, knapsack01 } from './knapsack.js';

function bruteForceKnapsack(items: { weight: number; value: number }[], capacity: number) {
  let best = 0;
  for (let mask = 0; mask < 1 << items.length; mask++) {
    let w = 0;
    let v = 0;
    for (let i = 0; i < items.length; i++) {
      if (mask & (1 << i)) {
        w += items[i]!.weight;
        v += items[i]!.value;
      }
    }
    if (w <= capacity && v > best) best = v;
  }
  return best;
}

describe('knapsack01 (FR-10)', () => {
  it('matches subset enumeration and returns a consistent selection (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ weight: fc.integer({ min: 0, max: 30 }), value: fc.integer({ min: 0, max: 50 }) }),
          { maxLength: 12 },
        ),
        fc.integer({ min: 0, max: 100 }),
        (items, capacity) => {
          const r = knapsack01(items, capacity);
          expect(r.value).toBe(bruteForceKnapsack(items, capacity));
          const w = r.selected.reduce((s, i) => s + items[i]!.weight, 0);
          const v = r.selected.reduce((s, i) => s + items[i]!.value, 0);
          expect(w).toBe(r.weight);
          expect(w).toBeLessThanOrEqual(capacity);
          expect(v).toBe(r.value);
          expect(greedyKnapsack(items, capacity).value).toBeLessThanOrEqual(r.value);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('rejects non-integer weights and oversized tables', () => {
    expect(() => knapsack01([{ weight: 1.5, value: 1 }], 10)).toThrow(RangeError);
    expect(() => knapsack01([{ weight: 1, value: 1 }], 100_000_000)).toThrow(RangeError);
  });

  it('discretisation is conservative', () => {
    const d = discretize([2500, 999, 1], 10_000, 100);
    expect(d.unit).toBe(100);
    expect(d.capacity).toBe(100);
    expect(d.weights).toEqual([25, 10, 1]);
  });
});

describe('firstFitDecreasing', () => {
  it('never exceeds either capacity dimension and honours eligibility (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ weight: fc.integer({ min: 1, max: 60 }), volume: fc.integer({ min: 1, max: 60 }) }),
          { maxLength: 40 },
        ),
        fc.array(
          fc.record({
            weightCap: fc.integer({ min: 1, max: 120 }),
            volumeCap: fc.integer({ min: 1, max: 120 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        (items, bins) => {
          const eligible = (i: number, b: number) => (i + b) % 3 !== 0;
          const r = firstFitDecreasing(items, bins, eligible);
          bins.forEach((bin, b) => {
            expect(r.weightLoad[b]).toBeLessThanOrEqual(bin.weightCap);
            expect(r.volumeLoad[b]).toBeLessThanOrEqual(bin.volumeCap);
          });
          items.forEach((_, i) => {
            const b = r.binOf[i]!;
            if (b >= 0) expect(eligible(i, b)).toBe(true);
            else expect(r.unplaced).toContain(i);
          });
        },
      ),
      { numRuns: 200 },
    );
  });
});
