import { InitDataError, validateInitData, type TelegramWebAppUser } from '@avp/telegram';
import type { FastifyReply, FastifyRequest } from 'fastify';

const SCHEME = /^tma\s+(.+)$/i;

export interface TmaAuthOptions {
  /** TELEGRAM_BOT_TOKEN. Without it nobody can be authenticated. */
  botToken: string | undefined;
  /** Maximum age of `auth_date` (seconds). Default comes from @avp/telegram (24 h). */
  initDataMaxAgeSeconds?: number | undefined;
}

/** Returns the verified Telegram user, or sends 401 and returns undefined. */
export function authenticateTma(
  req: FastifyRequest,
  reply: FastifyReply,
  opts: TmaAuthOptions,
): TelegramWebAppUser | undefined {
  const initData = SCHEME.exec(req.headers.authorization ?? '')?.[1];
  if (initData && opts.botToken) {
    try {
      const options =
        opts.initDataMaxAgeSeconds === undefined
          ? {}
          : { maxAgeSeconds: opts.initDataMaxAgeSeconds };
      return validateInitData(initData, opts.botToken, options).user;
    } catch (err) {
      if (!(err instanceof InitDataError)) throw err;
      // The reason is logged for operators, never returned to the client.
      req.log.warn({ code: err.code }, 'initData rejected');
    }
  }
  void reply.code(401).send({ error: 'unauthorized', requestId: req.id });
  return undefined;
}
