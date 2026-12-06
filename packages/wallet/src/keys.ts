/** Idempotency keys for wallet_transactions (unique in DB). */
export const ledgerKeys = {
  topup: (telegramPaymentChargeId: string) => `topup:${telegramPaymentChargeId}`,
  hold: (generationId: string) => `hold:${generationId}`,
  capture: (generationId: string) => `capture:${generationId}`,
  release: (generationId: string) => `release:${generationId}`,
};
