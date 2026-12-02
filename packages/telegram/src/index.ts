/**
 * Telegram helpers: initData validation and Stars helpers arrive in Phase 3–4
 * (docs/SECURITY.md, docs/WALLET_SPECIFICATION.md).
 */

/** Telegram requires answerPreCheckoutQuery within 10 seconds. */
export const PRE_CHECKOUT_DEADLINE_MS = 10_000;

/** Currency code for Telegram Stars payments. */
export const STARS_CURRENCY = 'XTR';
