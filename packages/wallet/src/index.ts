/**
 * Ledger vocabulary shared by api/worker (docs/WALLET_SPECIFICATION.md).
 * Stars top-up is implemented (Phase 4); reserve/capture/release arrive with generations (Phase 5).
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

export * from './errors.js';
export * from './keys.js';
export * from './service.js';
export { lockUserAccount, postCapture, postHold, postRelease, type HoldParams } from './holds.js';
export { postTopup, type PostingResult, type Tx, type TopupParams } from './topup.js';
