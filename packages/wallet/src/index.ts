/**
 * Ledger vocabulary shared by api/worker (docs/WALLET_SPECIFICATION.md).
 * Posting logic (reserve/capture/release, Stars top-up) is implemented in Phase 4.
 */

export const SYSTEM_ACCOUNT_CODES = [
  'STARS_FUNDING',
  'GENERATION_REVENUE',
  'PROMO',
  'ADJUSTMENT',
] as const;
export type SystemAccountCode = (typeof SYSTEM_ACCOUNT_CODES)[number];

export type WalletBucket = 'AVAILABLE' | 'RESERVED';
export type EntryDirection = 'DEBIT' | 'CREDIT';

/** Idempotency keys for wallet_transactions (unique in DB). */
export const ledgerKeys = {
  topup: (telegramPaymentChargeId: string) => `topup:${telegramPaymentChargeId}`,
  hold: (generationId: string) => `hold:${generationId}`,
  capture: (generationId: string) => `capture:${generationId}`,
  release: (generationId: string) => `release:${generationId}`,
};
