import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  consentRequestSchema,
  type SessionResponse,
} from '@avp/contracts';
import { InitDataError, validateInitData, type TelegramWebAppUser } from '@avp/telegram';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthStore, ConsentRecord } from './store.js';

export type { AuthStore, ConsentRecord, RegisteredUser } from './store.js';

export interface AuthPluginOptions {
  /** TELEGRAM_BOT_TOKEN. Without it every auth route answers 503. */
  botToken: string | undefined;
  store: AuthStore;
  /** Maximum age of `auth_date` (seconds). Default comes from @avp/telegram (24 h). */
  initDataMaxAgeSeconds?: number;
}

const SCHEME = /^tma\s+(.+)$/i;

function consentIsCurrent(consent: ConsentRecord | null): boolean {
  return (
    consent !== null &&
    consent.mediaProcessingConsent &&
    consent.termsVersion === CURRENT_TERMS_VERSION &&
    consent.privacyVersion === CURRENT_PRIVACY_VERSION
  );
}

/** True when the user has not yet accepted the current Terms / Privacy Policy. */
export async function isConsentRequired(store: AuthStore, userId: string): Promise<boolean> {
  return !consentIsCurrent(await store.latestConsent(userId));
}

/**
 * Mini App authentication: every request carries `Authorization: tma <initData>`; the HMAC and
 * `auth_date` are checked on each call, so the backend keeps no session state.
 */
export const authPlugin: FastifyPluginAsync<AuthPluginOptions> = async (app, opts) => {
  const { botToken, store } = opts;

  /** Returns the verified Telegram user, or sends 401 and returns undefined. */
  function authenticate(req: FastifyRequest, reply: FastifyReply): TelegramWebAppUser | undefined {
    const initData = SCHEME.exec(req.headers.authorization ?? '')?.[1];
    if (initData && botToken) {
      try {
        const options =
          opts.initDataMaxAgeSeconds === undefined
            ? {}
            : { maxAgeSeconds: opts.initDataMaxAgeSeconds };
        return validateInitData(initData, botToken, options).user;
      } catch (err) {
        if (!(err instanceof InitDataError)) throw err;
        // The reason is logged for operators, never returned to the client.
        req.log.warn({ code: err.code }, 'initData rejected');
      }
    }
    void reply.code(401).send({ error: 'unauthorized', requestId: req.id });
    return undefined;
  }

  const notConfigured = (req: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'not_configured', requestId: req.id });

  app.post('/auth/telegram', async (req, reply) => {
    if (!botToken) return notConfigured(req, reply);
    const telegramUser = authenticate(req, reply);
    if (!telegramUser) return reply;

    const registered = await store.registerTelegramUser(telegramUser);
    if (registered.status !== 'ACTIVE') {
      return reply.code(403).send({ error: 'user_blocked', requestId: req.id });
    }
    const consent = await store.latestConsent(registered.userId);
    const body: SessionResponse = {
      userId: registered.userId,
      isNew: registered.isNew,
      consent: {
        required: !consentIsCurrent(consent),
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      },
    };
    return body;
  });

  app.post('/consent', async (req, reply) => {
    if (!botToken) return notConfigured(req, reply);
    const telegramUser = authenticate(req, reply);
    if (!telegramUser) return reply;

    const parsed = consentRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', requestId: req.id });
    }
    const request = parsed.data;
    if (!request.mediaProcessingConsent) {
      return reply.code(422).send({ error: 'consent_required', requestId: req.id });
    }
    if (
      request.termsVersion !== CURRENT_TERMS_VERSION ||
      request.privacyVersion !== CURRENT_PRIVACY_VERSION
    ) {
      return reply.code(409).send({
        error: 'consent_version_mismatch',
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        requestId: req.id,
      });
    }

    const registered = await store.registerTelegramUser(telegramUser);
    if (registered.status !== 'ACTIVE') {
      return reply.code(403).send({ error: 'user_blocked', requestId: req.id });
    }
    // Idempotent: repeating the same consent does not add rows.
    if (consentIsCurrent(await store.latestConsent(registered.userId))) {
      return { recorded: false };
    }
    await store.recordConsent(registered.userId, request);
    return reply.code(201).send({ recorded: true });
  });
};
