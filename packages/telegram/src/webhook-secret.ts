import { createHash, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Constant-time check of the `X-Telegram-Bot-Api-Secret-Token` header against the configured secret.
 * Fails closed: a missing or empty configured secret never matches.
 */
export function verifyWebhookSecret(
  received: string | string[] | undefined,
  expected: string | undefined,
): boolean {
  if (!expected || typeof received !== 'string' || received.length === 0) return false;
  // Hashing first gives both sides the same length, so the comparison never short-circuits on it.
  return timingSafeEqual(digest(received), digest(expected));
}
