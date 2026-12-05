import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InitDataError, validateInitData, verifyWebhookSecret } from './index.js';

const BOT_TOKEN = '123456789:TEST-bot-token-not-real';
const AUTH_DATE = 1_700_000_000;
const NOW = new Date((AUTH_DATE + 60) * 1000);

// Known-answer vectors computed by an independent implementation (Python hmac/hashlib).
const KNOWN_USER =
  '%7B%22id%22%3A279058397%2C%22first_name%22%3A%22Ivan%22%2C%22last_name%22%3A%22Test%22%2C%22username%22%3A%22ivan_test%22%2C%22language_code%22%3A%22ru%22%2C%22is_premium%22%3Atrue%7D';
const KNOWN_HASH = 'b73a8227b7992dceef3d36169f256af0a8d42dc83bc6771ea4e31e7a07ab565b';
const KNOWN_INIT_DATA = `auth_date=1700000000&query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=${KNOWN_USER}&hash=${KNOWN_HASH}`;
const SIG = 'signature=c2lnbmF0dXJlLXBsYWNlaG9sZGVy';
const WITH_SIGNATURE_INCLUDED = `auth_date=1700000000&query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=${KNOWN_USER}&${SIG}&hash=32860f7e7717e054d20c0795712d5a2fd12616e20796fe4053d948a10b64f4d1`;
const WITH_SIGNATURE_EXCLUDED = `auth_date=1700000000&query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=${KNOWN_USER}&${SIG}&hash=${KNOWN_HASH}`;

/** Builds a correctly signed initData string (same algorithm as the docs). */
function sign(fields: Record<string, string>, token = BOT_TOKEN): string {
  const dataCheckString = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

const userJson = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id: 42, first_name: 'Anna', ...extra });

function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(InitDataError);
    expect((err as InitDataError).code).toBe(code);
    return;
  }
  throw new Error(`expected InitDataError(${code}), nothing was thrown`);
}

describe('validateInitData', () => {
  it('accepts the independent known-answer vector', () => {
    const result = validateInitData(KNOWN_INIT_DATA, BOT_TOKEN, { now: NOW });
    expect(result.user).toEqual({
      id: 279058397,
      firstName: 'Ivan',
      lastName: 'Test',
      username: 'ivan_test',
      languageCode: 'ru',
      isPremium: true,
    });
    expect(result.authDate).toEqual(new Date(AUTH_DATE * 1000));
    expect(result.queryId).toBe('AAHdF6IQAAAAAN0XohDhrOrc');
  });

  it('accepts `signature` both included in and excluded from the data-check-string', () => {
    expect(validateInitData(WITH_SIGNATURE_INCLUDED, BOT_TOKEN, { now: NOW }).user.id).toBe(
      279058397,
    );
    expect(validateInitData(WITH_SIGNATURE_EXCLUDED, BOT_TOKEN, { now: NOW }).user.id).toBe(
      279058397,
    );
  });

  it('accepts locally signed data with only an id', () => {
    const initData = sign({ auth_date: String(AUTH_DATE), user: JSON.stringify({ id: 7 }) });
    const { user } = validateInitData(initData, BOT_TOKEN, { now: NOW });
    expect(user).toEqual({ id: 7, isPremium: false });
  });

  it('rejects a different bot token', () => {
    expectCode(
      () => validateInitData(KNOWN_INIT_DATA, '987654321:OTHER-token', { now: NOW }),
      'bad_signature',
    );
  });

  it('rejects tampered fields', () => {
    const tampered = KNOWN_INIT_DATA.replace('279058397', '279058398');
    expectCode(() => validateInitData(tampered, BOT_TOKEN, { now: NOW }), 'bad_signature');
    const extra = `${KNOWN_INIT_DATA}&start_param=evil`;
    expectCode(() => validateInitData(extra, BOT_TOKEN, { now: NOW }), 'bad_signature');
  });

  it('rejects missing or malformed hash', () => {
    const noHash = KNOWN_INIT_DATA.replace(/&hash=.*$/, '');
    expectCode(() => validateInitData(noHash, BOT_TOKEN, { now: NOW }), 'missing_hash');
    expectCode(
      () => validateInitData(KNOWN_INIT_DATA.replace(KNOWN_HASH, 'zz'), BOT_TOKEN, { now: NOW }),
      'missing_hash',
    );
  });

  it('rejects empty, oversized and duplicate-key input', () => {
    expectCode(() => validateInitData('', BOT_TOKEN), 'malformed');
    expectCode(() => validateInitData('a'.repeat(9000), BOT_TOKEN), 'malformed');
    expectCode(
      () => validateInitData(`${KNOWN_INIT_DATA}&user=x`, BOT_TOKEN, { now: NOW }),
      'malformed',
    );
    expectCode(() => validateInitData(KNOWN_INIT_DATA, ''), 'malformed');
  });

  it('rejects expired data, honours maxAgeSeconds', () => {
    const later = new Date((AUTH_DATE + 25 * 3600) * 1000);
    expectCode(() => validateInitData(KNOWN_INIT_DATA, BOT_TOKEN, { now: later }), 'expired');
    const justBefore = new Date((AUTH_DATE + 23 * 3600) * 1000);
    expect(validateInitData(KNOWN_INIT_DATA, BOT_TOKEN, { now: justBefore }).user.id).toBe(
      279058397,
    );
    expectCode(
      () => validateInitData(KNOWN_INIT_DATA, BOT_TOKEN, { now: NOW, maxAgeSeconds: 30 }),
      'expired',
    );
  });

  it('rejects auth_date from the future and invalid auth_date', () => {
    const early = new Date((AUTH_DATE - 3600) * 1000);
    expectCode(
      () => validateInitData(KNOWN_INIT_DATA, BOT_TOKEN, { now: early }),
      'invalid_auth_date',
    );
    for (const bad of ['abc', '0', '', '-5', '1.5']) {
      const initData = sign({ auth_date: bad, user: userJson() });
      expectCode(() => validateInitData(initData, BOT_TOKEN, { now: NOW }), 'invalid_auth_date');
    }
    const missing = sign({ user: userJson() });
    expectCode(() => validateInitData(missing, BOT_TOKEN, { now: NOW }), 'invalid_auth_date');
  });

  it('validates the user object only after the signature', () => {
    const base = { auth_date: String(AUTH_DATE) };
    expectCode(() => validateInitData(sign(base), BOT_TOKEN, { now: NOW }), 'missing_user');
    for (const user of [
      'not json',
      '[]',
      'null',
      JSON.stringify({ id: '5' }),
      JSON.stringify({ id: -1 }),
      JSON.stringify({ id: 1.5 }),
      JSON.stringify({ id: 2 ** 60 }),
    ]) {
      expectCode(
        () => validateInitData(sign({ ...base, user }), BOT_TOKEN, { now: NOW }),
        'invalid_user',
      );
    }
  });

  it('ignores over-long or non-string profile fields', () => {
    const user = userJson({ username: 'x'.repeat(100), first_name: 5, language_code: ['ru'] });
    const { user: parsed } = validateInitData(
      sign({ auth_date: String(AUTH_DATE), user }),
      BOT_TOKEN,
      { now: NOW },
    );
    expect(parsed).toEqual({ id: 42, isPremium: false });
  });
});

describe('verifyWebhookSecret', () => {
  it('matches only the exact secret', () => {
    expect(verifyWebhookSecret('s3cret-value', 's3cret-value')).toBe(true);
    expect(verifyWebhookSecret('s3cret-valuE', 's3cret-value')).toBe(false);
    expect(verifyWebhookSecret('s3cret', 's3cret-value')).toBe(false);
  });

  it('fails closed on missing values', () => {
    expect(verifyWebhookSecret(undefined, 's3cret-value')).toBe(false);
    expect(verifyWebhookSecret('', 's3cret-value')).toBe(false);
    expect(verifyWebhookSecret(['s3cret-value'], 's3cret-value')).toBe(false);
    expect(verifyWebhookSecret('anything', undefined)).toBe(false);
    expect(verifyWebhookSecret('', '')).toBe(false);
  });
});
