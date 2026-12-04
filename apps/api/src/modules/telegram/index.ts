import { createHash } from 'node:crypto';
import { WEBHOOK_SECRET_HEADER, verifyWebhookSecret } from '@avp/telegram';
import type { FastifyPluginAsync } from 'fastify';

/** Only `update_id` is relied upon here; handlers narrow the rest (grammY types in Phase 3b). */
export interface TelegramUpdate {
  update_id: number;
  [key: string]: unknown;
}

export type UpdateHandler = (update: TelegramUpdate) => Promise<void>;

export type ClaimResult = 'new' | 'duplicate';

export interface WebhookEventStore {
  /** Records the event once; a repeated (provider, eventKey) is reported as `duplicate`. */
  claim(event: {
    provider: string;
    eventKey: string;
    payloadHash: string;
    signatureVerified: boolean;
  }): Promise<ClaimResult>;
  finish(
    provider: string,
    eventKey: string,
    outcome: { status: 'PROCESSED' | 'IGNORED' | 'FAILED'; error?: string },
  ): Promise<void>;
}

export interface TelegramWebhookOptions {
  /** TELEGRAM_WEBHOOK_SECRET. Without it the route answers 503. */
  secret: string | undefined;
  events: WebhookEventStore;
  onUpdate: UpdateHandler;
}

const PROVIDER = 'telegram';

function parseUpdate(body: unknown): TelegramUpdate | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const updateId = (body as Record<string, unknown>).update_id;
  if (typeof updateId !== 'number' || !Number.isSafeInteger(updateId) || updateId < 0) {
    return undefined;
  }
  return body as TelegramUpdate;
}

/**
 * Telegram webhook (ADR-0009): verify the secret, deduplicate by `update_id`, hand the update to
 * the handler. Once an update is accepted the answer is always 200, even if the handler fails,
 * otherwise Telegram retries the same update endlessly; failures are recorded as FAILED.
 */
export const telegramWebhookPlugin: FastifyPluginAsync<TelegramWebhookOptions> = async (
  app,
  opts,
) => {
  app.post('/telegram/webhook', async (req, reply) => {
    if (!opts.secret) {
      return reply.code(503).send({ error: 'not_configured', requestId: req.id });
    }
    if (!verifyWebhookSecret(req.headers[WEBHOOK_SECRET_HEADER], opts.secret)) {
      return reply.code(401).send({ error: 'unauthorized', requestId: req.id });
    }
    const update = parseUpdate(req.body);
    if (!update) {
      return reply.code(400).send({ error: 'invalid_update', requestId: req.id });
    }

    const eventKey = String(update.update_id);
    const claim = await opts.events.claim({
      provider: PROVIDER,
      eventKey,
      payloadHash: createHash('sha256').update(JSON.stringify(update)).digest('hex'),
      signatureVerified: true,
    });
    if (claim === 'duplicate') return { ok: true, duplicate: true };

    try {
      await opts.onUpdate(update);
      await opts.events.finish(PROVIDER, eventKey, { status: 'PROCESSED' });
    } catch (err) {
      req.log.error({ err, updateId: update.update_id }, 'telegram update handler failed');
      await opts.events
        .finish(PROVIDER, eventKey, {
          status: 'FAILED',
          error: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
        })
        .catch((finishErr: unknown) =>
          req.log.error({ err: finishErr }, 'could not record webhook failure'),
        );
    }
    return { ok: true };
  });
};
