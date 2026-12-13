import { describe, expect, it } from 'vitest';
import { createOrderSchema, updateOrderSchema } from './orders.js';
import { graphImportSchema } from './graph.js';
import { createBenchmarkSchema } from './plans.js';
import { errorHttpStatus, ErrorCode } from '../errors.js';

const validOrder = {
  externalRef: 'ORD-1',
  destination: { nodeId: 'n1' },
  items: [{ sku: 'SKU-1', quantity: 2 }],
  window: { earliest: '2026-12-14T08:00:00Z', latest: '2026-12-14T12:00:00Z' },
};

describe('order schemas', () => {
  it('applies defaults and coerces dates', () => {
    const o = createOrderSchema.parse(validOrder);
    expect(o.priority).toBe(5);
    expect(o.window.hard).toBe(true);
    expect(o.window.earliest).toBeInstanceOf(Date);
    expect(o.serviceDurationSec).toBe(300);
  });

  it('rejects inverted windows, duplicate SKUs and missing destinations', () => {
    expect(
      createOrderSchema.safeParse({
        ...validOrder,
        window: { earliest: '2026-12-14T12:00:00Z', latest: '2026-12-14T08:00:00Z' },
      }).success,
    ).toBe(false);
    expect(
      createOrderSchema.safeParse({
        ...validOrder,
        items: [
          { sku: 'A', quantity: 1 },
          { sku: 'A', quantity: 1 },
        ],
      }).success,
    ).toBe(false);
    expect(createOrderSchema.safeParse({ ...validOrder, destination: {} }).success).toBe(false);
  });

  it('does not inject defaults into partial updates', () => {
    const u = updateOrderSchema.parse({ version: 3, priority: 9 });
    expect(u).toEqual({ version: 3, priority: 9 });
  });
});

describe('graph schema', () => {
  it('rejects negative and non-finite weights', () => {
    const base = { nodes: [{ id: 'a', lat: 0, lng: 0 }] };
    for (const distanceM of [-1, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(
        graphImportSchema.safeParse({
          ...base,
          edges: [{ from: 'a', to: 'a', distanceM, travelSec: 1 }],
        }).success,
      ).toBe(false);
    }
  });
});

describe('benchmark schema', () => {
  it('only accepts algorithms belonging to the family', () => {
    expect(
      createBenchmarkSchema.safeParse({ family: 'knapsack', algorithms: ['dijkstra'], size: 10 })
        .success,
    ).toBe(false);
    expect(
      createBenchmarkSchema.safeParse({ family: 'knapsack', algorithms: ['knapsack-dp'], size: 10 })
        .success,
    ).toBe(true);
  });
});

describe('error codes', () => {
  it('maps every code to an HTTP status', () => {
    for (const code of Object.values(ErrorCode)) {
      expect(errorHttpStatus[code]).toBeGreaterThanOrEqual(400);
    }
    expect(errorHttpStatus.STALE_VERSION).toBe(409);
    expect(errorHttpStatus.INVALID_TRANSITION).toBe(422);
    expect(errorHttpStatus.RATE_LIMITED).toBe(429);
  });
});
