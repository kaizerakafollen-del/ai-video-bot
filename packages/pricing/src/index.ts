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
