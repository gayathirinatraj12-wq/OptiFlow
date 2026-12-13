import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
  isTerminal,
  machines,
  orderTransitions,
  planTransitions,
  vehicleTransitions,
} from './state-machines.js';

describe('state machines', () => {
  it('every target state is itself a known state', () => {
    for (const [name, table] of Object.entries(machines)) {
      const states = new Set(Object.keys(table));
      for (const [from, targets] of Object.entries(table)) {
        for (const to of targets as readonly string[]) {
          expect(states.has(to), `${name}: ${from} → ${to}`).toBe(true);
        }
      }
    }
  });

  it('has no self-transitions', () => {
    for (const table of Object.values(machines)) {
      for (const [from, targets] of Object.entries(table)) {
        expect((targets as readonly string[]).includes(from)).toBe(false);
      }
    }
  });

  it('follows the PRD order happy path', () => {
    const path = ['DRAFT', 'PENDING', 'RESERVED', 'PLANNED', 'DISPATCHED', 'DELIVERED'] as const;
    for (let i = 1; i < path.length; i++) {
      expect(canTransition(orderTransitions, path[i - 1]!, path[i]!)).toBe(true);
    }
    expect(isTerminal(orderTransitions, 'DELIVERED')).toBe(true);
    expect(isTerminal(orderTransitions, 'CANCELLED')).toBe(true);
  });

  it('does not allow cancelling a dispatched or delivered order', () => {
    expect(canTransition(orderTransitions, 'DISPATCHED', 'CANCELLED')).toBe(false);
    expect(canTransition(orderTransitions, 'DELIVERED', 'CANCELLED')).toBe(false);
  });

  it('follows the PRD plan happy path and keeps STALE terminal', () => {
    const path = ['QUEUED', 'RUNNING', 'CANDIDATE', 'APPROVED', 'DISPATCHED', 'COMPLETED'] as const;
    for (let i = 1; i < path.length; i++) {
      expect(canTransition(planTransitions, path[i - 1]!, path[i]!)).toBe(true);
    }
    expect(isTerminal(planTransitions, 'STALE')).toBe(true);
    expect(canTransition(planTransitions, 'CANDIDATE', 'STALE')).toBe(true);
  });

  it('excludes maintenance vehicles from assignment', () => {
    expect(canTransition(vehicleTransitions, 'MAINTENANCE', 'ASSIGNED')).toBe(false);
  });

  it('assertTransition throws a typed error', () => {
    expect(() => assertTransition('order', orderTransitions, 'DELIVERED', 'PENDING')).toThrow(
      InvalidTransitionError,
    );
    expect(() => assertTransition('order', orderTransitions, 'PENDING', 'RESERVED')).not.toThrow();
  });
});
