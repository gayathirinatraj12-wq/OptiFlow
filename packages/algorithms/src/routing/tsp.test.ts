import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRng } from '../structures/prng.js';
import { heldKarp, nearestNeighborTour, tourCost, twoOptTour } from './tsp.js';

function randomDirectedCost(seed: number, n: number) {
  const rng = createRng(seed);
  const m = Array.from({ length: n }, () => Array.from({ length: n }, () => rng.int(1, 100)));
  return (i: number, j: number) => (i === j ? 0 : m[i]![j]!);
}

function bruteForceTsp(n: number, cost: (i: number, j: number) => number): number {
  let best = Infinity;
  const rest = Array.from({ length: n - 1 }, (_, i) => i + 1);
  const permute = (arr: number[], k: number) => {
    if (k === arr.length) {
      best = Math.min(best, tourCost(arr, cost));
      return;
    }
    for (let i = k; i < arr.length; i++) {
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
      permute(arr, k + 1);
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
    }
  };
  permute(rest, 0);
  return best;
}

describe('tour algorithms (FR-07)', () => {
  it('AC-09: directed 2-opt never returns a worse tour than its start (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 2, max: 25 }), (seed, n) => {
        const cost = randomDirectedCost(seed, n);
        const start = nearestNeighborTour(n, cost);
        const improved = twoOptTour(start, cost);
        expect(improved.cost).toBeLessThanOrEqual(tourCost(start, cost));
        expect([...improved.tour].sort((a, b) => a - b)).toEqual([...start].sort((a, b) => a - b));
      }),
      { numRuns: 200 },
    );
  });

  it('Held–Karp equals brute force and lower-bounds the heuristics (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 1, max: 7 }), (seed, n) => {
        const cost = randomDirectedCost(seed, n);
        const exact = heldKarp(n, cost);
        expect(exact.cost).toBe(n === 1 ? 0 : bruteForceTsp(n, cost));
        expect(tourCost(exact.tour, cost)).toBe(exact.cost);
        const heuristic = twoOptTour(nearestNeighborTour(n, cost), cost).cost;
        expect(exact.cost).toBeLessThanOrEqual(heuristic);
      }),
      { numRuns: 150 },
    );
  });

  it('refuses Held–Karp beyond 15 stops', () => {
    expect(() => heldKarp(17, () => 1)).toThrow(RangeError);
  });
});
