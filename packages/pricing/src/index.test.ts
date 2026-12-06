import { describe, expect, it } from 'vitest';
import { ceilDiv, priceFromProviderCost, quoteForDuration, type PriceRules } from './index.js';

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

describe('quoteForDuration', () => {
  const fixed = { kind: 'fixed_credits', by_duration_credits: { '5': 100, '10': 200 } };

  it('fixed_credits: price by duration, no provider cost', () => {
    expect(quoteForDuration(fixed, 5, 0)).toEqual({ credits: 100n, providerCostUsdMicros: 0n });
    expect(quoteForDuration(fixed, 10, 0).credits).toBe(200n);
  });

  it('fixed_credits: records the provider cost when the formula has one', () => {
    const withCost = { ...fixed, by_duration_usd_micros: { '5': 490000, '10': 980000 } };
    expect(quoteForDuration(withCost, 5, 0)).toEqual({
      credits: 100n,
      providerCostUsdMicros: 490000n,
    });
    expect(quoteForDuration(withCost, 10, 0).providerCostUsdMicros).toBe(980000n);
  });

  it('fixed_table: goes through the margin formula', () => {
    const table = {
      kind: 'fixed_table',
      by_duration_usd_micros: { '5': 350000 },
      overhead_usd_micros: 25000,
      failure_reserve_bp: 500,
      star_usd_micros: 13000,
      credits_per_xtr: 1,
      min_price_credits: 10,
      rounding_step_credits: 1,
    };
    const quote = quoteForDuration(table, 5, 4000);
    expect(quote.providerCostUsdMicros).toBe(350000n);
    expect(quote.credits).toBeGreaterThan(0n);
  });

  it('rejects unknown kinds, unsupported durations and malformed formulas', () => {
    expect(() => quoteForDuration(fixed, 7, 0)).toThrow(RangeError);
    expect(() => quoteForDuration({ kind: 'magic' }, 5, 0)).toThrow(RangeError);
    expect(() => quoteForDuration(null, 5, 0)).toThrow(RangeError);
    expect(() =>
      quoteForDuration({ kind: 'fixed_credits', by_duration_credits: { '5': 0 } }, 5, 0),
    ).toThrow(RangeError);
    expect(() =>
      quoteForDuration({ kind: 'fixed_credits', by_duration_credits: { '5': -1 } }, 5, 0),
    ).toThrow(RangeError);
  });
});
