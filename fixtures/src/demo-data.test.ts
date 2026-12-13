import { describe, expect, it } from 'vitest';
import { buildDemoData } from './demo-data.js';

describe('demo data', () => {
  it('matches the PRD demo scenario sizes', () => {
    const d = buildDemoData();
    expect(d.warehouses).toHaveLength(3);
    expect(d.vehicles).toHaveLength(20);
    expect(d.orders).toHaveLength(100);
    expect(d.graph.nodes.length).toBeGreaterThanOrEqual(2_000);
    expect(new Set(d.orders.map((o) => o.externalRef)).size).toBe(100);
  });

  it('is reproducible for a seed and different across seeds', () => {
    expect(JSON.stringify(buildDemoData(1))).toBe(JSON.stringify(buildDemoData(1)));
    expect(JSON.stringify(buildDemoData(1))).not.toBe(JSON.stringify(buildDemoData(2)));
  });

  it('contains no personal data', () => {
    const text = JSON.stringify(buildDemoData());
    expect(text).not.toMatch(/@|street|phone/i);
  });
});
