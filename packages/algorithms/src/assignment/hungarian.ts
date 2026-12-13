export interface AssignmentResult {
  /** Column assigned to each row, or -1 when the row is left unassigned. */
  rowToCol: number[];
  /** Sum of costs over real, feasible assigned pairs. */
  cost: number;
  /** Rows left unassigned (dummy column or infeasible pair). */
  unassignedRows: number[];
  /** Total of the unassigned penalties paid. */
  penalty: number;
  status: 'OPTIMAL';
}

/**
 * Hungarian algorithm (Kuhn–Munkres with potentials), O(N³) with N = rows + cols
 * (PRD FR-09).
 *
 * `cost[r][c]` is the cost of giving trip r to vehicle c; `Infinity` marks an infeasible pair.
 * The matrix may be rectangular. It is padded to N×N:
 *  - dummy columns for row r cost `unassignedPenalty[r]` (default: the infeasible cost, i.e.
 *    leave a row unassigned only when it cannot be served);
 *  - dummy rows cost 0;
 *  - infeasible pairs cost BIG, larger than any combination of real costs and penalties, so the
 *    optimum never uses one when an alternative exists. Any that remain are reported as
 *    unassigned, never returned as assignments.
 *
 * The result is optimal for the padded problem: first the fewest rows left unserved, then the
 * lowest total cost.
 */
export function hungarian(
  cost: readonly (readonly number[])[],
  unassignedPenalty?: readonly number[],
): AssignmentResult {
  const rows = cost.length;
  const cols = rows === 0 ? 0 : cost[0]!.length;
  for (const row of cost) {
    if (row.length !== cols) throw new RangeError('cost matrix must be rectangular');
    for (const x of row) {
      if (Number.isNaN(x) || x < 0) throw new RangeError('costs must be non-negative or Infinity');
    }
  }
  if (rows === 0) return { rowToCol: [], cost: 0, unassignedRows: [], penalty: 0, status: 'OPTIMAL' };

  // One dummy column per row (so any row may stay unassigned) and one dummy row per column.
  const N = rows + cols;
  let finiteSum = 0;
  for (const row of cost) for (const x of row) if (Number.isFinite(x)) finiteSum += x;
  for (const p of unassignedPenalty ?? []) {
    if (!Number.isFinite(p) || p < 0) throw new RangeError('penalties must be finite, ≥ 0');
    finiteSum += p;
  }
  const BIG = (finiteSum + 1) * (N + 1);
  const at = (r: number, c: number): number => {
    if (r >= rows) return 0;
    if (c >= cols) return unassignedPenalty?.[r] ?? BIG;
    const x = cost[r]![c]!;
    return Number.isFinite(x) ? x : BIG;
  };

  // e-maxx formulation, 1-indexed; p[j] = row matched to column j.
  const u = new Float64Array(N + 1);
  const v = new Float64Array(N + 1);
  const p = new Int32Array(N + 1);
  const way = new Int32Array(N + 1);
  for (let i = 1; i <= N; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(N + 1).fill(Infinity);
    const used = new Uint8Array(N + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= N; j++) {
        if (used[j] === 1) continue;
        const cur = at(i0 - 1, j - 1) - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= N; j++) {
        if (used[j] === 1) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  const rowToCol = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= N; j++) {
    const r = p[j]! - 1;
    if (r >= 0 && r < rows && j - 1 < cols && Number.isFinite(cost[r]![j - 1]!)) {
      rowToCol[r] = j - 1;
    }
  }
  let total = 0;
  let penalty = 0;
  const unassignedRows: number[] = [];
  for (let r = 0; r < rows; r++) {
    const c = rowToCol[r]!;
    if (c >= 0) total += cost[r]![c]!;
    else {
      unassignedRows.push(r);
      penalty += unassignedPenalty?.[r] ?? 0;
    }
  }
  return { rowToCol, cost: total, unassignedRows, penalty, status: 'OPTIMAL' };
}

/** Greedy cheapest-pair assignment; a lab baseline with no optimality guarantee. */
export function greedyAssignment(cost: readonly (readonly number[])[]): AssignmentResult {
  const pairs: [number, number, number][] = [];
  cost.forEach((row, r) =>
    row.forEach((x, c) => {
      if (Number.isFinite(x)) pairs.push([x, r, c]);
    }),
  );
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const rowToCol = new Array<number>(cost.length).fill(-1);
  const usedCol = new Set<number>();
  let total = 0;
  for (const [x, r, c] of pairs) {
    if (rowToCol[r] !== -1 || usedCol.has(c)) continue;
    rowToCol[r] = c;
    usedCol.add(c);
    total += x;
  }
  const unassignedRows = rowToCol.flatMap((c, r) => (c === -1 ? [r] : []));
  return { rowToCol, cost: total, unassignedRows, penalty: 0, status: 'OPTIMAL' as const };
}
