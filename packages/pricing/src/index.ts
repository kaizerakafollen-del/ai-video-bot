/**
 * Integer-only price math (docs/PRICING_ENGINE.md §3). All money values are bigint:
 * provider cost in USD micros, user price in credits (1 credit = 1 XTR on MVP).
 * Quote lifecycle / persistence is Phase 4.
 */

export const BP_DENOMINATOR = 10_000n;

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new RangeError('ceilDiv: divisor must be positive');
  if (a < 0n) throw new RangeError('ceilDiv: dividend must be non-negative');
  return (a + b - 1n) / b;
}

export interface PriceRules {
  targetMarginBp: bigint;
  overheadUsdMicros: bigint;
  failureReserveBp: bigint;
  starUsdMicros: bigint;
  creditsPerXtr: bigint;
  minPriceCredits: bigint;
  roundingStepCredits: bigint;
}

export interface PriceBreakdown {
  providerCostUsdMicros: bigint;
  failureReserveUsdMicros: bigint;
  totalCostUsdMicros: bigint;
  xtr: bigint;
  credits: bigint;
}

export function priceFromProviderCost(
  providerCostUsdMicros: bigint,
  r: PriceRules,
): PriceBreakdown {
  if (providerCostUsdMicros < 0n) throw new RangeError('provider cost must be non-negative');
  if (r.targetMarginBp < 0n || r.targetMarginBp >= BP_DENOMINATOR) {
    throw new RangeError('targetMarginBp must be in [0, 10000)');
  }
  if (r.roundingStepCredits <= 0n) throw new RangeError('roundingStepCredits must be positive');

  const failureReserveUsdMicros = ceilDiv(
    providerCostUsdMicros * r.failureReserveBp,
    BP_DENOMINATOR,
  );
  const totalCostUsdMicros = providerCostUsdMicros + r.overheadUsdMicros + failureReserveUsdMicros;
  const xtr = ceilDiv(
    totalCostUsdMicros * BP_DENOMINATOR,
    r.starUsdMicros * (BP_DENOMINATOR - r.targetMarginBp),
  );
  const rounded = ceilDiv(xtr * r.creditsPerXtr, r.roundingStepCredits) * r.roundingStepCredits;
  const credits = rounded > r.minPriceCredits ? rounded : r.minPriceCredits;
  return { providerCostUsdMicros, failureReserveUsdMicros, totalCostUsdMicros, xtr, credits };
}

export interface DurationQuote {
  credits: bigint;
  /** Estimated provider cost in USD micros (0 for fixed-credit formulas, e.g. the mock model). */
  providerCostUsdMicros: bigint;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function integerField(source: Record<string, unknown>, key: string): bigint {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`pricing formula: "${key}" must be a non-negative integer`);
  }
  return BigInt(value);
}

/**
 * Price of one generation from a stored `pricing_formula` (model_pricing_versions).
 * Supported kinds:
 *  - `fixed_credits`: `{ by_duration_credits: { "5": 100, "10": 200 } }` — the price is set directly.
 *    An optional `by_duration_usd_micros` table records the provider cost for reporting only;
 *  - `fixed_table`: provider cost by duration plus overhead, failure reserve and margin (§3).
 * Throws RangeError for an unknown kind, an unsupported duration or a malformed formula.
 */
export function quoteForDuration(
  formula: unknown,
  durationSeconds: number,
  targetMarginBp: number,
): DurationQuote {
  if (!isRecord(formula)) throw new RangeError('pricing formula must be an object');
  const key = String(durationSeconds);

  if (formula.kind === 'fixed_credits') {
    const table = formula.by_duration_credits;
    if (!isRecord(table) || !(key in table)) {
      throw new RangeError(`no price for a ${durationSeconds}s video`);
    }
    const credits = integerField(table, key);
    if (credits <= 0n) throw new RangeError('price must be positive');
    const costs = formula.by_duration_usd_micros;
    const providerCostUsdMicros = isRecord(costs) && key in costs ? integerField(costs, key) : 0n;
    return { credits, providerCostUsdMicros };
  }

  if (formula.kind === 'fixed_table') {
    const table = formula.by_duration_usd_micros;
    if (!isRecord(table) || !(key in table)) {
      throw new RangeError(`no provider cost for a ${durationSeconds}s video`);
    }
    const cost = integerField(table, key);
    const breakdown = priceFromProviderCost(cost, {
      targetMarginBp: BigInt(targetMarginBp),
      overheadUsdMicros: integerField(formula, 'overhead_usd_micros'),
      failureReserveBp: integerField(formula, 'failure_reserve_bp'),
      starUsdMicros: integerField(formula, 'star_usd_micros'),
      creditsPerXtr: integerField(formula, 'credits_per_xtr'),
      minPriceCredits: integerField(formula, 'min_price_credits'),
      roundingStepCredits: integerField(formula, 'rounding_step_credits'),
    });
    return { credits: breakdown.credits, providerCostUsdMicros: cost };
  }

  throw new RangeError('unknown pricing formula kind');
}
