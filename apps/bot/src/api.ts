/**
 * Thin Telegram Bot API client on top of `fetch` (ADR-0010: no grammY dependency for now).
 * Only the methods the project needs. The bot token is part of the request URL, so errors never
 * include the URL or the underlying network error text.
 */

export interface WebAppInfo {
  url: string;
}

export interface InlineKeyboardButton {
  text: string;
  web_app?: WebAppInfo;
  url?: string;
  callback_data?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface SendMessageOptions {
  replyMarkup?: InlineKeyboardMarkup;
}

export interface BotCommand {
  command: string;
  description: string;
}

export type MenuButton =
  { type: 'default' } | { type: 'web_app'; text: string; web_app: WebAppInfo };

export interface BotIdentity {
  id: number;
  first_name: string;
  username?: string;
}

export interface WebhookInfo {
  url: string;
  pending_update_count: number;
  last_error_date?: number;
  last_error_message?: string;
}

export interface SetWebhookParams {
  url: string;
  secretToken: string;
  allowedUpdates: string[];
  dropPendingUpdates?: boolean;
}

export interface InvoiceLinkParams {
  title: string;
  description: string;
  /** Opaque payload returned in pre_checkout_query / successful_payment (1-128 bytes). */
  payload: string;
  /** Prices in Telegram Stars (currency XTR); exactly one item is allowed for Stars. */
  prices: { label: string; amount: number }[];
}

export interface VideoUpload {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export interface TelegramApi {
  /** Uploads a video file to a chat; resolves with Telegram's file id when it returns one. */
  sendVideo(
    chatId: number,
    video: VideoUpload,
    options?: { caption?: string },
  ): Promise<{ fileId?: string }>;
  /** Stars invoice link (currency XTR, no provider token) for `WebApp.openInvoice`. */
  createInvoiceLink(params: InvoiceLinkParams): Promise<string>;
  answerPreCheckoutQuery(
    queryId: string,
    answer: { ok: true } | { ok: false; error: string },
  ): Promise<void>;
  sendMessage(chatId: number, text: string, options?: SendMessageOptions): Promise<void>;
  setMyCommands(commands: BotCommand[]): Promise<void>;
  setChatMenuButton(button: MenuButton): Promise<void>;
  setWebhook(params: SetWebhookParams): Promise<void>;
  getWebhookInfo(): Promise<WebhookInfo>;
  getMe(): Promise<BotIdentity>;
}

export interface TelegramApiErrorDetails {
  errorCode?: number;
  retryAfter?: number;
}

export class TelegramApiError extends Error {
  readonly method: string;
  readonly errorCode: number | undefined;
  /** Seconds to wait before retrying, when Telegram asks for it (HTTP 429). */
  readonly retryAfter: number | undefined;

  constructor(method: string, message: string, details: TelegramApiErrorDetails = {}) {
    super(`telegram ${method}: ${message}`);
    this.name = 'TelegramApiError';
    this.method = method;
    this.errorCode = details.errorCode;
    this.retryAfter = details.retryAfter;
  }
}

export interface FetchTelegramApiOptions {
  token: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

interface TelegramResponse {
  ok?: unknown;
  result?: unknown;
  description?: unknown;
  error_code?: unknown;
  parameters?: { retry_after?: unknown };
}

export function createFetchTelegramApi(options: FetchTelegramApiOptions): TelegramApi {
  const { token } = options;
  if (token.length === 0) throw new Error('Telegram bot token must not be empty');
  const doFetch = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? 'https://api.telegram.org';
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function call<T>(
    method: string,
    params: Record<string, unknown> = {},
    form?: FormData,
    requestTimeoutMs: number = timeoutMs,
  ): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}/bot${token}/${method}`, {
        method: 'POST',
        // With FormData fetch sets the multipart content type (and boundary) itself.
        ...(form ? {} : { headers: { 'content-type': 'application/json' } }),
        body: form ?? JSON.stringify(params),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch {
      // The original error may mention the URL (and with it the token): drop it.
      throw new TelegramApiError(method, 'request failed (network error or timeout)');
    }

    let body: TelegramResponse;
    try {
      body = (await response.json()) as TelegramResponse;
    } catch {
      const message = `unexpected response (HTTP ${response.status})`;
      throw new TelegramApiError(method, message, { errorCode: response.status });
    }

    if (body.ok !== true) {
      const retryAfter = body.parameters?.retry_after;
      const description =
        typeof body.description === 'string' ? body.description : `HTTP ${response.status}`;
      const errorCode = typeof body.error_code === 'number' ? body.error_code : response.status;
      const details: TelegramApiErrorDetails = { errorCode };
      if (typeof retryAfter === 'number') details.retryAfter = retryAfter;
      throw new TelegramApiError(method, description, details);
    }
    return body.result as T;
  }

  return {
    async sendMessage(chatId, text, opts = {}) {
      await call('sendMessage', {
        chat_id: chatId,
        text,
        ...(opts.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
      });
    },
    async setMyCommands(commands) {
      await call('setMyCommands', { commands });
    },
    async setChatMenuButton(button) {
      await call('setChatMenuButton', { menu_button: button });
    },
    async setWebhook({ url, secretToken, allowedUpdates, dropPendingUpdates }) {
      await call('setWebhook', {
        url,
        secret_token: secretToken,
        allowed_updates: allowedUpdates,
        ...(dropPendingUpdates ? { drop_pending_updates: true } : {}),
      });
    },
    async sendVideo(chatId, video, opts = {}) {
      const form = new FormData();
      form.set('chat_id', String(chatId));
      form.set(
        'video',
        new Blob([new Uint8Array(video.bytes)], { type: video.contentType }),
        video.filename,
      );
      form.set('supports_streaming', 'true');
      if (opts.caption) form.set('caption', opts.caption);
      const message = await call<{ video?: { file_id?: unknown } }>('sendVideo', {}, form, 60_000);
      const fileId = message.video?.file_id;
      return typeof fileId === 'string' ? { fileId } : {};
    },
    createInvoiceLink: ({ title, description, payload, prices }) =>
      call<string>('createInvoiceLink', {
        title,
        description,
        payload,
        currency: 'XTR',
        prices,
      }),
    async answerPreCheckoutQuery(queryId, answer) {
      await call('answerPreCheckoutQuery', {
        pre_checkout_query_id: queryId,
        ok: answer.ok,
        ...(answer.ok ? {} : { error_message: answer.error }),
      });
    },
    getWebhookInfo: () => call<WebhookInfo>('getWebhookInfo'),
    getMe: () => call<BotIdentity>('getMe'),
  };
}
