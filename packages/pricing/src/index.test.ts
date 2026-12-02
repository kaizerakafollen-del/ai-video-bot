import { describe, expect, it } from 'vitest';
import { ceilDiv, priceFromProviderCost, type PriceRules } from './index.js';

const rules: PriceRules = {
  targetMarginBp: 4000n,
  overheadUsdMicros: 25_000n,
  failureReserveBp: 500n,
  starUsdMicros: 13_000n,
  creditsPerXtr: 1n,
  minPriceCredits: 10n,
  roundingStepCredits: 1n,
};

describe('pricing math', () => {
  it('ceilDiv rounds up', () => {
    expect(ceilDiv(10n, 5n)).toBe(2n);
    expect(ceilDiv(11n, 5n)).toBe(3n);
    expect(ceilDiv(0n, 5n)).toBe(0n);
    expect(() => ceilDiv(1n, 0n)).toThrow(RangeError);
  });

  it('Kling 2.5 Turbo 5s, margin 40%, no overhead → 45 XTR (ТЗ §4.3)', () => {
    const p = priceFromProviderCost(350_000n, {
      ...rules,
      overheadUsdMicros: 0n,
      failureReserveBp: 0n,
    });
    expect(p.xtr).toBe(45n);
    expect(p.credits).toBe(45n);
  });

  it('with overhead and failure reserve → 51 XTR', () => {
    expect(priceFromProviderCost(350_000n, rules).credits).toBe(51n);
  });

  it('applies minimum price and rounding step', () => {
    expect(priceFromProviderCost(1_000n, rules).credits).toBe(10n);
    expect(priceFromProviderCost(350_000n, { ...rules, roundingStepCredits: 5n }).credits).toBe(
      55n,
    );
  });
});
