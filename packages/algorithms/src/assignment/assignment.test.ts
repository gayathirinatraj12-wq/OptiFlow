import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { greedyAssignment, hungarian } from './hungarian.js';

/** Exhaustive oracle: maximise assigned rows, then minimise cost. */
function bruteForce(cost: number[][]): { assigned: number; cost: number } {
  const rows = cost.length;
  const cols = cost[0]?.length ?? 0;
  let best = { assigned: -1, cost: Infinity };
  const usedCol = new Array<boolean>(cols).fill(false);
  const rec = (r: number, assigned: number, total: number) => {
    if (r === rows) {
      if (assigned > best.assigned || (assigned === best.assigned && total < best.cost)) {
        best = { assigned, cost: total };
      }
      return;
    }
    rec(r + 1, assigned, total); // leave row r unassigned
    for (let c = 0; c < cols; c++) {
      if (!usedCol[c] && Number.isFinite(cost[r]![c]!)) {
        usedCol[c] = true;
        rec(r + 1, assigned + 1, total + cost[r]![c]!);
        usedCol[c] = false;
      }
    }
  };
  rec(0, 0, 0);
  return best;
}

const matrix = fc
  .tuple(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 6 }))
  .chain(([r, c]) =>
    fc.array(
      fc.array(
        fc.oneof(
          { weight: 5, arbitrary: fc.integer({ min: 0, max: 50 }) },
          { weight: 1, arbitrary: fc.constant(Infinity) },
        ),
        { minLength: c, maxLength: c },
      ),
      { minLength: r, maxLength: r },
    ),
  );

describe('hungarian (FR-09)', () => {
  it('AC-12: matches the brute-force optimum on small rectangular instances (property)', () => {
    fc.assert(
      fc.property(matrix, (cost) => {
        const r = hungarian(cost);
        const oracle = bruteForce(cost);
        expect(cost.length - r.unassignedRows.length).toBe(oracle.assigned);
        expect(r.cost).toBe(oracle.cost);
        // Validity: each column used at most once and only feasible pairs returned.
        const used = r.rowToCol.filter((c) => c >= 0);
        expect(new Set(used).size).toBe(used.length);
        r.rowToCol.forEach((c, row) => {
          if (c >= 0) expect(Number.isFinite(cost[row]![c]!)).toBe(true);
        });
        // Greedy never beats the optimum when it serves the same number of rows.
        const greedy = greedyAssignment(cost);
        if (greedy.unassignedRows.length === r.unassignedRows.length) {
          expect(greedy.cost).toBeGreaterThanOrEqual(r.cost);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('uses penalties to leave a row unassigned when serving it costs more', () => {
    const r = hungarian([[100], [1]], [10, 10]);
    // Only one vehicle: give it to row 1 (cost 1) and pay 10 for row 0.
    expect(r.rowToCol).toEqual([-1, 0]);
    expect(r.cost).toBe(1);
    expect(r.penalty).toBe(10);
  });

  it('handles empty and fully infeasible matrices', () => {
    expect(hungarian([]).rowToCol).toEqual([]);
    const r = hungarian([[Infinity, Infinity]]);
    expect(r.rowToCol).toEqual([-1]);
    expect(r.unassignedRows).toEqual([0]);
  });
});
