/**
 * Telegram helpers (docs/SECURITY.md, docs/WALLET_SPECIFICATION.md):
 * initData validation and webhook secret check (Phase 3), Stars helpers (Phase 4).
 */

export * from './init-data.js';
export * from './webhook-secret.js';

/** Telegram requires answerPreCheckoutQuery within 10 seconds. */
export const PRE_CHECKOUT_DEADLINE_MS = 10_000;

/** Currency code for Telegram Stars payments. */
export const STARS_CURRENCY = 'XTR';
