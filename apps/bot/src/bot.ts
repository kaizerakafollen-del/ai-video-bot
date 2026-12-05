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
}

export interface BotDeps {
  api: TelegramApi;
  /** Idempotent find-or-create of the user (and wallet account); implemented by apps/api. */
  registerUser(user: BotUser): Promise<RegistrationResult>;
  /** Public HTTPS URL of the Mini App. Without it replies carry no "open app" button. */
  miniAppUrl?: string | undefined;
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

  return {
    async handleUpdate(update) {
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
