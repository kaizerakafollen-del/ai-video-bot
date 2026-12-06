import type { InlineKeyboardMarkup, TelegramApi } from './api.js';
import { OPEN_APP_BUTTON, TEXTS } from './texts.js';

export interface BotUser {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
  isPremium: boolean;
}

export interface RegistrationResult {
  status: 'ACTIVE' | 'BLOCKED' | 'DELETED';
  isNew: boolean;
  /** True when the user has not accepted the current Terms / Privacy Policy yet. */
  consentRequired: boolean;
}

export interface BotLogger {
  debug(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface PreCheckoutQuery {
  id: string;
  fromId: number;
  currency: string;
  totalAmount: number;
  payload: string;
}

export type PreCheckoutDecision = { ok: true } | { ok: false; error: string };

export interface SuccessfulPayment {
  fromId: number;
  chatId: number;
  currency: string;
  totalAmount: number;
  payload: string;
  chargeId: string;
  providerChargeId?: string;
}

export type PaymentOutcome =
  | { status: 'credited'; credits: string; balance: string }
  | { status: 'duplicate' }
  | { status: 'rejected' };

/** Payment rules live in apps/api; the bot only relays Telegram's two payment updates. */
export interface BotPayments {
  /** Must answer within ~10 s (Telegram's limit), so it may only do fast database work. */
  preCheckout(query: PreCheckoutQuery): Promise<PreCheckoutDecision>;
  successfulPayment(payment: SuccessfulPayment): Promise<PaymentOutcome>;
}

export interface BotDeps {
  api: TelegramApi;
  /** Idempotent find-or-create of the user (and wallet account); implemented by apps/api. */
  registerUser(user: BotUser): Promise<RegistrationResult>;
  /** Public HTTPS URL of the Mini App. Without it replies carry no "open app" button. */
  miniAppUrl?: string | undefined;
  /** Without it payment updates are ignored (and pre-checkout queries are declined). */
  payments?: BotPayments;
  logger?: BotLogger;
}

/** A webhook payload. Treated as untrusted: everything below is checked at runtime. */
export interface IncomingUpdate {
  update_id: number;
  [key: string]: unknown;
}

export interface Bot {
  handleUpdate(update: IncomingUpdate): Promise<void>;
}

interface IncomingMessage {
  chatId: number;
  text: string;
  from: BotUser;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** Extracts a text message from a private chat sent by a human; anything else is ignored. */
function parseMessage(update: IncomingUpdate): IncomingMessage | undefined {
  const message = update.message;
  if (!isRecord(message) || !isRecord(message.chat) || !isRecord(message.from)) return undefined;
  const { chat, from } = message;
  if (chat.type !== 'private' || from.is_bot === true) return undefined;
  if (
    typeof chat.id !== 'number' ||
    typeof from.id !== 'number' ||
    typeof message.text !== 'string'
  ) {
    return undefined;
  }
  if (!Number.isSafeInteger(from.id) || from.id <= 0) return undefined;
  return {
    chatId: chat.id,
    text: message.text,
    from: {
      id: from.id,
      firstName: str(from.first_name),
      lastName: str(from.last_name),
      username: str(from.username),
      languageCode: str(from.language_code),
      isPremium: from.is_premium === true,
    },
  };
}

function parsePreCheckout(update: IncomingUpdate): PreCheckoutQuery | undefined {
  const q = update.pre_checkout_query;
  if (!isRecord(q) || !isRecord(q.from)) return undefined;
  if (typeof q.id !== 'string' || typeof q.currency !== 'string') return undefined;
  if (typeof q.total_amount !== 'number' || typeof q.invoice_payload !== 'string') return undefined;
  if (typeof q.from.id !== 'number' || !Number.isSafeInteger(q.from.id)) return undefined;
  return {
    id: q.id,
    fromId: q.from.id,
    currency: q.currency,
    totalAmount: q.total_amount,
    payload: q.invoice_payload,
  };
}

function parseSuccessfulPayment(update: IncomingUpdate): SuccessfulPayment | undefined {
  const m = update.message;
  if (!isRecord(m) || !isRecord(m.chat) || !isRecord(m.from) || !isRecord(m.successful_payment)) {
    return undefined;
  }
  const p = m.successful_payment;
  if (typeof m.chat.id !== 'number' || typeof m.from.id !== 'number') return undefined;
  if (typeof p.currency !== 'string' || typeof p.total_amount !== 'number') return undefined;
  if (typeof p.invoice_payload !== 'string') return undefined;
  const chargeId = str(p.telegram_payment_charge_id);
  if (!chargeId) return undefined;
  const providerChargeId = str(p.provider_payment_charge_id);
  return {
    fromId: m.from.id,
    chatId: m.chat.id,
    currency: p.currency,
    totalAmount: p.total_amount,
    payload: p.invoice_payload,
    chargeId,
    ...(providerChargeId ? { providerChargeId } : {}),
  };
}

/** `/start`, `/start payload`, `/start@botname` → "start". Other text → undefined. */
function parseCommand(text: string): string | undefined {
  return /^\/([a-zA-Z0-9_]{1,32})(?:@[a-zA-Z0-9_]+)?(?:\s|$)/.exec(text)?.[1]?.toLowerCase();
}

function isHttpsUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function createBot(deps: BotDeps): Bot {
  const { api, logger } = deps;
  const appUrl = isHttpsUrl(deps.miniAppUrl) ? deps.miniAppUrl : undefined;

  const openAppKeyboard = (): InlineKeyboardMarkup | undefined =>
    appUrl
      ? { inline_keyboard: [[{ text: OPEN_APP_BUTTON, web_app: { url: appUrl } }]] }
      : undefined;

  async function reply(chatId: number, text: string, withAppButton = false): Promise<void> {
    const replyMarkup = withAppButton ? openAppKeyboard() : undefined;
    await api.sendMessage(chatId, text, replyMarkup ? { replyMarkup } : {});
  }

  async function onStart({ chatId, from }: IncomingMessage): Promise<void> {
    const registration = await deps.registerUser(from);
    if (registration.status !== 'ACTIVE') {
      await reply(chatId, TEXTS.blocked);
      return;
    }
    if (!appUrl) {
      logger?.warn({}, 'PUBLIC_BASE_URL is not an https URL: replies have no "open app" button');
      await reply(chatId, TEXTS.noAppUrl);
      return;
    }
    const text = registration.isNew
      ? TEXTS.welcomeNew
      : registration.consentRequired
        ? TEXTS.welcomeConsentPending
        : TEXTS.welcomeBack;
    await reply(chatId, text, true);
  }

  async function onPreCheckout(query: PreCheckoutQuery): Promise<void> {
    let decision: PreCheckoutDecision = { ok: false, error: TEXTS.paymentFailedTemporarily };
    if (deps.payments) {
      try {
        decision = await deps.payments.preCheckout(query);
      } catch (err) {
        logger?.error({ err }, 'pre_checkout_query handler failed');
      }
    }
    // Telegram needs an answer either way; a failed handler fails closed (no payment).
    await api.answerPreCheckoutQuery(query.id, decision);
  }

  async function onSuccessfulPayment(payment: SuccessfulPayment): Promise<void> {
    if (!deps.payments) {
      logger?.error(
        { chargeId: payment.chargeId },
        'successful_payment received but payments are not configured',
      );
      return;
    }
    let outcome: PaymentOutcome;
    try {
      outcome = await deps.payments.successfulPayment(payment);
    } catch (err) {
      // Money was taken: tell the user, then rethrow so the webhook records the update as FAILED.
      await api
        .sendMessage(payment.chatId, TEXTS.paymentDelayed(payment.chargeId))
        .catch(() => undefined);
      throw err;
    }
    if (outcome.status === 'credited') {
      await reply(payment.chatId, TEXTS.paymentCredited(outcome.credits, outcome.balance));
    } else if (outcome.status === 'rejected') {
      await reply(payment.chatId, TEXTS.paymentRejected(payment.chargeId));
    }
  }

  return {
    async handleUpdate(update) {
      const preCheckout = parsePreCheckout(update);
      if (preCheckout) {
        await onPreCheckout(preCheckout);
        return;
      }
      const payment = parseSuccessfulPayment(update);
      if (payment) {
        await onSuccessfulPayment(payment);
        return;
      }
      const message = parseMessage(update);
      if (!message) {
        logger?.debug(
          { updateId: update.update_id },
          'update ignored (not a private text message)',
        );
        return;
      }
      switch (parseCommand(message.text)) {
        case 'start':
          await onStart(message);
          return;
        case 'help':
          await reply(message.chatId, TEXTS.help, true);
          return;
        default:
          await reply(message.chatId, TEXTS.unknown);
      }
    },
  };
}
