import { describe, expect, it, vi } from 'vitest';
import { TelegramApiError, createFetchTelegramApi } from './api.js';

const TOKEN = '123456:SECRET-token';

function fakeFetch(body: unknown, status = 200) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('createFetchTelegramApi', () => {
  it('rejects an empty token', () => {
    expect(() => createFetchTelegramApi({ token: '' })).toThrow();
  });

  it('sendMessage posts JSON to the right URL', async () => {
    const f = fakeFetch({ ok: true, result: {} });
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    await api.sendMessage(5, 'hi', {
      replyMarkup: { inline_keyboard: [[{ text: 'Open', web_app: { url: 'https://x.y' } }]] },
    });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      chat_id: 5,
      text: 'hi',
      reply_markup: { inline_keyboard: [[{ text: 'Open', web_app: { url: 'https://x.y' } }]] },
    });
  });

  it('setWebhook sends snake_case params and omits drop_pending_updates by default', async () => {
    const f = fakeFetch({ ok: true, result: true });
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    await api.setWebhook({
      url: 'https://x.y/hook',
      secretToken: 's',
      allowedUpdates: ['message'],
    });
    const body = JSON.parse((f.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body).toEqual({
      url: 'https://x.y/hook',
      secret_token: 's',
      allowed_updates: ['message'],
    });
  });

  it('returns result of getMe', async () => {
    const f = fakeFetch({ ok: true, result: { id: 1, first_name: 'Bot', username: 'b_bot' } });
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    expect(await api.getMe()).toEqual({ id: 1, first_name: 'Bot', username: 'b_bot' });
  });

  it('maps API errors, including retry_after', async () => {
    const f = fakeFetch(
      {
        ok: false,
        error_code: 429,
        description: 'Too Many Requests',
        parameters: { retry_after: 7 },
      },
      429,
    );
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    const err = await api.sendMessage(1, 'x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err).toMatchObject({ method: 'sendMessage', errorCode: 429, retryAfter: 7 });
  });

  it('handles a non-JSON response', async () => {
    const f = vi.fn(async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch;
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    await expect(api.getMe()).rejects.toMatchObject({ errorCode: 502 });
  });

  it('never leaks the token in errors', async () => {
    const f = vi.fn(async () => {
      throw new Error(`connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/getMe`);
    }) as unknown as typeof fetch;
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    const err = (await api.getMe().catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.message).not.toContain(TOKEN);
    expect(String(err.stack)).not.toContain('SECRET-token');
  });

  it('sendVideo uploads multipart form data and returns the file id', async () => {
    const f = fakeFetch({ ok: true, result: { video: { file_id: 'FILE123' } } });
    const api = createFetchTelegramApi({ token: TOKEN, fetch: f });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const result = await api.sendVideo(
      7,
      { bytes, filename: 'video.mp4', contentType: 'video/mp4' },
      { caption: 'Готово' },
    );
    expect(result).toEqual({ fileId: 'FILE123' });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendVideo`);
    expect(init.headers).toBeUndefined();
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('chat_id')).toBe('7');
    expect(form.get('caption')).toBe('Готово');
    const file = form.get('video') as File;
    expect(file.name).toBe('video.mp4');
    expect(file.size).toBe(4);
  });
});
