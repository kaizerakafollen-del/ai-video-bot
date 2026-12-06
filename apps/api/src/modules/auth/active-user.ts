import type { FastifyReply, FastifyRequest } from 'fastify';
import { isConsentRequired } from './index.js';
import { authenticateTma, type TmaAuthOptions } from './tma.js';
import type { AuthStore, RegisteredUser } from './store.js';

export type ActiveUserGuard = (
  req: FastifyRequest,
  reply: FastifyReply,
  options?: { requireConsent?: boolean },
) => Promise<RegisteredUser | undefined>;

/**
 * Route guard: a verified Telegram user whose account is ACTIVE (and, when asked, who has accepted
 * the current Terms). Otherwise the reply has been sent and `undefined` is returned.
 */
export function createActiveUserGuard(
  opts: TmaAuthOptions & { authStore: AuthStore },
): ActiveUserGuard {
  return async (req, reply, options = {}) => {
    if (!opts.botToken) {
      void reply.code(503).send({ error: 'not_configured', requestId: req.id });
      return undefined;
    }
    const telegramUser = authenticateTma(req, reply, opts);
    if (!telegramUser) return undefined;
    const user = await opts.authStore.registerTelegramUser(telegramUser);
    if (user.status !== 'ACTIVE') {
      void reply.code(403).send({ error: 'user_blocked', requestId: req.id });
      return undefined;
    }
    if (options.requireConsent && (await isConsentRequired(opts.authStore, user.userId))) {
      void reply.code(403).send({ error: 'consent_required', requestId: req.id });
      return undefined;
    }
    return user;
  };
}
