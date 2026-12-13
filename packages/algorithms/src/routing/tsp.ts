/**
 * Single-vehicle tour algorithms on a directed cost function `cost(i, j)`, where node 0 is the
 * depot. A tour is the visiting order of nodes 1..n-1; the route is 0 → tour → 0.
 * These are the unconstrained building blocks used by the benchmark laboratory and as
 * reference points; constraint-aware versions live in `planning/`.
 */
export type CostFn = (i: number, j: number) => number;

export function tourCost(tour: readonly number[], cost: CostFn): number {
  if (tour.length === 0) return 0;
  let total = cost(0, tour[0]!);
  for (let k = 1; k < tour.length; k++) total += cost(tour[k - 1]!, tour[k]!);
  return total + cost(tour[tour.length - 1]!, 0);
}

/** Nearest neighbour from the depot: O(n²). The PRD route baseline. */
export function nearestNeighborTour(n: number, cost: CostFn): number[] {
  const visited = new Uint8Array(n);
  visited[0] = 1;
  const tour: number[] = [];
  let current = 0;
  for (let step = 1; step < n; step++) {
    let best = -1;
    let bestCost = Infinity;
    for (let j = 1; j < n; j++) {
      if (visited[j] === 0 && cost(current, j) < bestCost) {
        bestCost = cost(current, j);
        best = j;
      }
    }
    if (best < 0) {
      // Remaining nodes are unreachable from here; append them in index order.
      for (let j = 1; j < n; j++) if (visited[j] === 0) tour.push(j);
      break;
    }
    visited[best] = 1;
    tour.push(best);
    current = best;
  }
  return tour;
}

/**
 * 2-opt for directed costs. Reversing segment [i..j] changes the direction of every edge inside
 * it, so the move is evaluated by recomputing the affected span rather than the symmetric
 * four-edge shortcut. First-improvement; only strictly better moves are accepted, so the
 * result is never worse than the input (AC-09). O(n²) moves per pass, O(n) per evaluation.
 */
export function twoOptTour(
  initial: readonly number[],
  cost: CostFn,
  options: { maxPasses?: number; shouldStop?: () => boolean } = {},
): { tour: number[]; cost: number; passes: number; improvements: number } {
  const tour = [...initial];
  const n = tour.length;
  const at = (k: number) => (k < 0 || k >= n ? 0 : tour[k]!);
  const spanCost = (i: number, j: number, reversed: boolean): number => {
    // Cost of edges from position i-1 through j+1 with [i..j] optionally reversed.
    let total = 0;
    let prev = at(i - 1);
    for (let k = 0; k <= j - i; k++) {
      const node = reversed ? tour[j - k]! : tour[i + k]!;
      total += cost(prev, node);
      prev = node;
    }
    return total + cost(prev, at(j + 1));
  };
  let passes = 0;
  let improvements = 0;
  const maxPasses = options.maxPasses ?? 100;
  let improved = true;
  while (improved && passes < maxPasses) {
    improved = false;
    passes++;
    for (let i = 0; i < n - 1 && !improved; i++) {
      for (let j = i + 1; j < n; j++) {
        if (options.shouldStop?.()) return { tour, cost: tourCost(tour, cost), passes, improvements };
        const delta = spanCost(i, j, true) - spanCost(i, j, false);
        if (delta < -1e-9) {
          tour.splice(i, j - i + 1, ...tour.slice(i, j + 1).reverse());
          improvements++;
          improved = true;
          break;
        }
      }
    }
  }
  return { tour, cost: tourCost(tour, cost), passes, improvements };
}

export const HELD_KARP_MAX_STOPS = 15;

/**
 * Held–Karp exact TSP by dynamic programming over subsets: O(n² · 2ⁿ) time, O(n · 2ⁿ) memory.
 * Limited to 15 stops (plus the depot) for comparisons (PRD FR-07).
 */
export function heldKarp(n: number, cost: CostFn): { tour: number[]; cost: number } {
  const stops = n - 1;
  if (stops > HELD_KARP_MAX_STOPS) {
    throw new RangeError(`Held–Karp is limited to ${HELD_KARP_MAX_STOPS} stops`);
  }
  if (stops <= 0) return { tour: [], cost: 0 };
  const full = 1 << stops;
  // dp[mask * stops + last]: cheapest path from depot visiting `mask`, ending at stop `last`.
  const dp = new Float64Array(full * stops).fill(Infinity);
  const parent = new Int8Array(full * stops).fill(-1);
  for (let k = 0; k < stops; k++) dp[(1 << k) * stops + k] = cost(0, k + 1);
  for (let mask = 1; mask < full; mask++) {
    for (let last = 0; last < stops; last++) {
      const cur = dp[mask * stops + last]!;
      if (!(mask & (1 << last)) || cur === Infinity) continue;
      for (let next = 0; next < stops; next++) {
        if (mask & (1 << next)) continue;
        const nm = mask | (1 << next);
        const alt = cur + cost(last + 1, next + 1);
        if (alt < dp[nm * stops + next]!) {
          dp[nm * stops + next] = alt;
          parent[nm * stops + next] = last;
        }
      }
    }
  }
  let best = Infinity;
  let bestLast = -1;
  for (let last = 0; last < stops; last++) {
    const total = dp[(full - 1) * stops + last]! + cost(last + 1, 0);
    if (total < best) {
      best = total;
      bestLast = last;
    }
  }
  if (bestLast < 0) return { tour: [], cost: Infinity };
  const tour: number[] = [];
  let mask = full - 1;
  let last = bestLast;
  while (last >= 0) {
    tour.push(last + 1);
    const p = parent[mask * stops + last]!;
    mask &= ~(1 << last);
    last = p;
  }
  tour.reverse();
  return { tour, cost: best };
}
