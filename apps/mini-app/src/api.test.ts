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

  it('wallet and packages use GET with the tma header', async () => {
    const f = vi.fn(async (url: string, _i?: RequestInit) =>
      json(url === '/api/wallet' ? { available: '5', reserved: '0' } : []),
    );
    const api = createApiClient('init', f as unknown as typeof fetch);
    expect(await api.getWallet()).toEqual({ available: '5', reserved: '0' });
    expect(await api.getPackages()).toEqual([]);
    for (const call of f.mock.calls as [string, RequestInit][]) {
      expect(call[1].method).toBe('GET');
      expect((call[1].headers as Record<string, string>).authorization).toBe('tma init');
      expect(call[1].body).toBeUndefined();
    }
  });

  it('createInvoice posts the package code and returns the URL', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) =>
      json({ invoiceUrl: 'https://t.me/$x' }),
    );
    const api = createApiClient('init', f as unknown as typeof fetch);
    expect(await api.createInvoice('starter')).toBe('https://t.me/$x');
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/payments/invoice');
    expect(JSON.parse(init.body as string)).toEqual({ packageCode: 'starter' });
  });

  it('uploadImage sends the raw file with its own content type', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ assetId: 'a1' }, 201));
    const api = createApiClient('init', f as unknown as typeof fetch);
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    expect(await api.uploadImage(file)).toBe('a1');
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/uploads');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('image/png');
    expect(init.body).toBe(file);
  });

  it('createGeneration posts JSON; getGeneration and listGenerations use GET', async () => {
    const generation = {
      id: 'g1',
      status: 'PROCESSING',
      priceCredits: 100,
      durationSeconds: 5,
      createdAt: 'x',
    };
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json(generation));
    const api = createApiClient('init', f as unknown as typeof fetch);
    const input = { assetId: 'a', durationSeconds: 5, requestId: 'r', prompt: 'hi' };
    expect(await api.createGeneration(input)).toEqual(generation);
    await api.getGeneration('g1');
    await api.listGenerations();
    const calls = f.mock.calls as [string, RequestInit][];
    expect(JSON.parse(calls[0]![1].body as string)).toEqual(input);
    expect(calls[1]![0]).toBe('/api/generations/g1');
    expect(calls[1]![1].method).toBe('GET');
    expect(calls[2]![0]).toBe('/api/generations');
  });

  it('maps insufficient_funds to ApiError(402)', async () => {
    const f = vi.fn(async () => json({ error: 'insufficient_funds' }, 402));
    const api = createApiClient('init', f as unknown as typeof fetch);
    await expect(
      api.createGeneration({ assetId: 'a', durationSeconds: 5, requestId: 'r' }),
    ).rejects.toMatchObject({ status: 402, code: 'insufficient_funds' });
  });

  it('getTemplates uses GET; createGeneration passes templateSlug', async () => {
    const templates = [
      { slug: 'bouncy_dance', title: 'T', category: 'dance', durations: [5], prices: { '5': 85 } },
    ];
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json(templates));
    const api = createApiClient('init', f as unknown as typeof fetch);
    expect(await api.getTemplates()).toEqual(templates);
    await api.createGeneration({
      assetId: 'a',
      durationSeconds: 5,
      requestId: 'r',
      templateSlug: 'bouncy_dance',
    });
    const calls = f.mock.calls as [string, RequestInit][];
    expect(calls[0]![0]).toBe('/api/templates');
    expect(calls[0]![1].method).toBe('GET');
    expect(JSON.parse(String(calls[1]?.[1].body)).templateSlug).toBe('bouncy_dance');
  });

  it('references: list, add, remove and the image use the right routes', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/image')) return new Response(new Blob(['x'], { type: 'image/png' }));
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      if (init?.method === 'POST') return json({ id: 'r1', assetId: 'a1', createdAt: 'd' }, 201);
      return json([{ id: 'r1', assetId: 'a1', createdAt: 'd' }]);
    });
    const api = createApiClient('init', f as unknown as typeof fetch);
    expect(await api.listReferences()).toHaveLength(1);
    expect(await api.addReference('a1')).toMatchObject({ id: 'r1' });
    await api.removeReference('r1');
    expect((await api.getReferenceImage('r1')).size).toBe(1);
    const calls = f.mock.calls as [string, RequestInit][];
    expect(calls.map((c) => `${c[1].method} ${c[0]}`)).toEqual([
      'GET /api/references',
      'POST /api/references',
      'DELETE /api/references/r1',
      'GET /api/references/r1/image',
    ]);
    expect(JSON.parse(String(calls[1]?.[1].body))).toEqual({ assetId: 'a1' });
    for (const call of calls) {
      expect((call[1].headers as Record<string, string>).authorization).toBe('tma init');
    }
  });
});
