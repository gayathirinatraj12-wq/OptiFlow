export interface KnapsackItem {
  /** Non-negative integer (already discretised). */
  weight: number;
  value: number;
}

export interface KnapsackResult {
  selected: number[];
  value: number;
  weight: number;
  /** DP is exact for the discretised instance. */
  status: 'OPTIMAL';
}

/** Above this many DP cells the caller must discretise more coarsely. */
export const KNAPSACK_MAX_CELLS = 50_000_000;

/**
 * 0/1 knapsack by dynamic programming over capacity (PRD FR-10): O(n·C) time, O(C) values plus
 * an n·(C+1) bit table for reconstruction.
 */
export function knapsack01(items: readonly KnapsackItem[], capacity: number): KnapsackResult {
  if (!Number.isInteger(capacity) || capacity < 0) {
    throw new RangeError('capacity must be a non-negative integer');
  }
  for (const it of items) {
    if (!Number.isInteger(it.weight) || it.weight < 0) {
      throw new RangeError('item weights must be non-negative integers; discretise first');
    }
    if (!Number.isFinite(it.value) || it.value < 0) throw new RangeError('invalid item value');
  }
  const n = items.length;
  const width = capacity + 1;
  if (n * width > KNAPSACK_MAX_CELLS) {
    throw new RangeError(`knapsack too large (${n}×${width} cells); discretise capacity`);
  }
  const best = new Float64Array(width);
  const take = new Uint8Array(n * width);
  for (let i = 0; i < n; i++) {
    const { weight: w, value: v } = items[i]!;
    for (let c = capacity; c >= w; c--) {
      const alt = best[c - w]! + v;
      if (alt > best[c]!) {
        best[c] = alt;
        take[i * width + c] = 1;
      }
    }
  }
  const selected: number[] = [];
  let c = capacity;
  let weight = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (take[i * width + c] === 1) {
      selected.push(i);
      c -= items[i]!.weight;
      weight += items[i]!.weight;
    }
  }
  selected.reverse();
  return { selected, value: best[capacity]!, weight, status: 'OPTIMAL' };
}

/** Greedy by value density; a fast lab comparison with no optimality guarantee. */
export function greedyKnapsack(items: readonly KnapsackItem[], capacity: number) {
  const order = items
    .map((it, i) => ({ i, d: it.weight === 0 ? Infinity : it.value / it.weight }))
    .sort((a, b) => b.d - a.d || a.i - b.i);
  const selected: number[] = [];
  let weight = 0;
  let value = 0;
  for (const { i } of order) {
    const it = items[i]!;
    if (weight + it.weight <= capacity) {
      selected.push(i);
      weight += it.weight;
      value += it.value;
    }
  }
  return { selected: selected.sort((a, b) => a - b), value, weight };
}

/**
 * Discretises real weights into at most `buckets` capacity units. Weights are rounded UP, so
 * any selection feasible in units is feasible in reality (conservative).
 */
export function discretize(weights: readonly number[], capacity: number, buckets: number) {
  const unit = Math.max(1, capacity / buckets);
  return {
    unit,
    capacity: Math.floor(capacity / unit),
    weights: weights.map((w) => Math.ceil(w / unit - 1e-9)),
  };
}
