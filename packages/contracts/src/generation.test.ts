import { describe, expect, it } from 'vitest';
import {
  GENERATION_STATUSES,
  GENERATION_TRANSITIONS,
  TERMINAL_GENERATION_STATUSES,
  assertTransition,
  canTransition,
} from './generation.js';

describe('GENERATION_TRANSITIONS', () => {
  it('allows the happy path and forbids skipping the hold', () => {
    expect(canTransition('AWAITING_CONFIRMATION', 'RESERVED')).toBe(true);
    expect(canTransition('PROCESSING', 'SUCCEEDED')).toBe(true);
    expect(canTransition('AWAITING_CONFIRMATION', 'QUEUED')).toBe(false);
    expect(() => assertTransition('SUCCEEDED', 'FAILED')).toThrow(/SUCCEEDED -> FAILED/);
  });

  it('every status is reachable from DRAFT and terminal states are final', () => {
    const seen = new Set(['DRAFT']);
    const stack = ['DRAFT'] as (keyof typeof GENERATION_TRANSITIONS)[];
    while (stack.length) {
      for (const next of GENERATION_TRANSITIONS[stack.pop()!]) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    expect([...seen].sort()).toEqual([...GENERATION_STATUSES].sort());
    expect([...TERMINAL_GENERATION_STATUSES].sort()).toEqual(
      ['CANCELLED', 'FAILED', 'REFUNDED', 'TIMED_OUT'].sort(),
    );
  });
});
