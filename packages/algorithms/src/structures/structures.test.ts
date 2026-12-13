import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { MinHeap } from './min-heap.js';
import { createRng } from './prng.js';
import { backoffDelay, retryWithBackoff } from './retry.js';

describe('MinHeap', () => {
  it('pops in non-decreasing priority order and keeps the heap invariant', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1000, max: 1000 }), { maxLength: 300 }), (xs) => {
        const heap = new MinHeap<number>();
        xs.forEach((x, i) => {
          heap.push(x, i);
          if (!heap.checkInvariant()) throw new Error('invariant broken on push');
        });
        const out: number[] = [];
        while (!heap.isEmpty()) {
          out.push(heap.pop()!.priority);
          if (!heap.checkInvariant()) throw new Error('invariant broken on pop');
        }
        expect(out).toEqual([...xs].sort((a, b) => a - b));
      }),
    );
  });

  it('breaks ties by insertion order (deterministic)', () => {
    const heap = new MinHeap<string>();
    heap.push(1, 'a');
    heap.push(1, 'b');
    heap.push(0, 'c');
    heap.push(1, 'd');
    expect([heap.pop()!.value, heap.pop()!.value, heap.pop()!.value, heap.pop()!.value]).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
    expect(heap.pop()).toBeUndefined();
  });

  it('rejects NaN priorities', () => {
    expect(() => new MinHeap().push(Number.NaN, 1)).toThrow(RangeError);
  });
});

describe('createRng', () => {
  it('is deterministic per seed and within range', () => {
    const a = createRng(7);
    const b = createRng(7);
    for (let i = 0; i < 100; i++) {
      const x = a.int(3, 9);
      expect(x).toBe(b.int(3, 9));
      expect(x).toBeGreaterThanOrEqual(3);
      expect(x).toBeLessThanOrEqual(9);
    }
    expect(createRng(1).next()).not.toBe(createRng(2).next());
  });
});

describe('retryWithBackoff', () => {
  it('bounds delays by the exponential ceiling', () => {
    expect(backoffDelay(0, 100, 10_000, () => 0.999)).toBeLessThan(100);
    expect(backoffDelay(3, 100, 10_000, () => 0.999)).toBeLessThan(800);
    expect(backoffDelay(20, 100, 10_000, () => 0.999)).toBeLessThan(10_000);
  });

  it('retries transient failures and stops after maxAttempts', async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    await expect(
      retryWithBackoff(
        async () => {
          calls++;
          throw new Error('down');
        },
        { maxAttempts: 4, baseDelayMs: 10, maxDelayMs: 100, sleep },
      ),
    ).rejects.toThrow('down');
    expect(calls).toBe(4);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it('returns the first success and does not retry non-retryable errors', async () => {
    let calls = 0;
    const result = await retryWithBackoff(
      async (attempt) => {
        calls++;
        if (attempt < 2) throw new Error('flaky');
        return 'ok';
      },
      { maxAttempts: 5, baseDelayMs: 1, maxDelayMs: 1, sleep: async () => {} },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);

    calls = 0;
    await expect(
      retryWithBackoff(
        async () => {
          calls++;
          throw new Error('fatal');
        },
        { maxAttempts: 5, baseDelayMs: 1, maxDelayMs: 1, isRetryable: () => false },
      ),
    ).rejects.toThrow('fatal');
    expect(calls).toBe(1);
  });
});
