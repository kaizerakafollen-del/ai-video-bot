import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './api.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('api client', () => {
  it('bootstrapSession sends the tma header and returns the session', async () => {
    const session = {
      userId: 'u',
      isNew: true,
      consent: { required: true, termsVersion: '1', privacyVersion: '1' },
    };
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json(session));
    const api = createApiClient('query_id=1&hash=abc', f as unknown as typeof fetch);
    expect(await api.bootstrapSession()).toEqual(session);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/telegram');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('tma query_id=1&hash=abc');
  });

  it('acceptConsent posts versions with media consent', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ recorded: true }, 201));
    const api = createApiClient('x', f as unknown as typeof fetch);
    await api.acceptConsent({ termsVersion: '2', privacyVersion: '3' });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/consent');
    expect(JSON.parse(init.body as string)).toEqual({
      termsVersion: '2',
      privacyVersion: '3',
      mediaProcessingConsent: true,
    });
  });

  it('maps error responses to ApiError with the server code', async () => {
    const f = vi.fn(async () => json({ error: 'user_blocked' }, 403));
    const api = createApiClient('x', f as unknown as typeof fetch);
    const err = await api.bootstrapSession().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, code: 'user_blocked' });
  });

  it('maps network failures to ApiError(0)', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const api = createApiClient('x', f as unknown as typeof fetch);
    await expect(api.bootstrapSession()).rejects.toMatchObject({ status: 0, code: 'network' });
  });
});
