import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Validation of Mini App `initData` (docs/SECURITY.md).
 *
 * Bot-token HMAC method from the Telegram docs:
 *   secret_key        = HMAC_SHA256(key = "WebAppData", message = <bot_token>)
 *   data_check_string = all received fields except `hash`, sorted by key, as `key=value`, joined by "\n"
 *   hash              = hex(HMAC_SHA256(key = secret_key, message = data_check_string))
 *
 * The docs do not say explicitly whether the newer `signature` field belongs to the string for this
 * method (it is excluded only for the Ed25519 third-party method). We accept both variants: forging
 * either one requires the bot token, so this does not weaken the check.
 */

/** Hard cap on the raw string, a cheap guard against oversized headers. */
const MAX_INIT_DATA_LENGTH = 8 * 1024;
/** How far in the future `auth_date` may be (clock skew). */
const MAX_FUTURE_SKEW_SECONDS = 60;

export const DEFAULT_INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

export type InitDataErrorCode =
  | 'malformed'
  | 'missing_hash'
  | 'bad_signature'
  | 'invalid_auth_date'
  | 'expired'
  | 'missing_user'
  | 'invalid_user';

export class InitDataError extends Error {
  readonly code: InitDataErrorCode;

  constructor(code: InitDataErrorCode) {
    super(`invalid initData: ${code}`);
    this.name = 'InitDataError';
    this.code = code;
  }
}

export interface TelegramWebAppUser {
  /** Telegram user id (fits into a JS safe integer). */
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
  isPremium: boolean;
}

export interface ValidatedInitData {
  user: TelegramWebAppUser;
  authDate: Date;
  queryId?: string;
  startParam?: string;
}

export interface ValidateInitDataOptions {
  /** Reject data older than this. Default: 24 hours. */
  maxAgeSeconds?: number;
  /** Injectable clock for tests. */
  now?: Date;
}

function secretKey(botToken: string): Buffer {
  return createHmac('sha256', 'WebAppData').update(botToken).digest();
}

function dataCheckString(entries: ReadonlyArray<readonly [string, string]>): string {
  return [...entries]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

function matches(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function optionalString(value: unknown, maxLength = 256): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
    ? value
    : undefined;
}

function parseUser(raw: string | null): TelegramWebAppUser {
  if (raw === null) throw new InitDataError('missing_user');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InitDataError('invalid_user');
  }
  if (typeof parsed !== 'object' || parsed === null) throw new InitDataError('invalid_user');
  const u = parsed as Record<string, unknown>;
  if (typeof u.id !== 'number' || !Number.isSafeInteger(u.id) || u.id <= 0) {
    throw new InitDataError('invalid_user');
  }
  return {
    id: u.id,
    firstName: optionalString(u.first_name),
    lastName: optionalString(u.last_name),
    username: optionalString(u.username, 64),
    languageCode: optionalString(u.language_code, 16),
    isPremium: u.is_premium === true,
  };
}

/**
 * Verifies the signature first and only then parses the (untrusted until verified) user JSON.
 * Throws {@link InitDataError}; callers must not leak the specific code to clients.
 */
export function validateInitData(
  initData: string,
  botToken: string,
  options: ValidateInitDataOptions = {},
): ValidatedInitData {
  if (initData.length === 0 || initData.length > MAX_INIT_DATA_LENGTH || botToken.length === 0) {
    throw new InitDataError('malformed');
  }

  const params = new URLSearchParams(initData);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) throw new InitDataError('malformed');

  const hash = params.get('hash');
  if (hash === null || !/^[0-9a-fA-F]{64}$/.test(hash)) throw new InitDataError('missing_hash');

  const fields = [...params.entries()].filter(([key]) => key !== 'hash');
  const candidates = [fields];
  if (params.has('signature')) candidates.push(fields.filter(([key]) => key !== 'signature'));

  const key = secretKey(botToken);
  const signatureOk = candidates.some((candidate) =>
    matches(createHmac('sha256', key).update(dataCheckString(candidate)).digest('hex'), hash),
  );
  if (!signatureOk) throw new InitDataError('bad_signature');

  const authDateRaw = params.get('auth_date');
  const authDateSeconds =
    authDateRaw !== null && /^\d{1,12}$/.test(authDateRaw) ? Number(authDateRaw) : NaN;
  if (!Number.isSafeInteger(authDateSeconds) || authDateSeconds <= 0) {
    throw new InitDataError('invalid_auth_date');
  }
  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (authDateSeconds > nowSeconds + MAX_FUTURE_SKEW_SECONDS) {
    throw new InitDataError('invalid_auth_date');
  }
  const maxAge = options.maxAgeSeconds ?? DEFAULT_INIT_DATA_MAX_AGE_SECONDS;
  if (nowSeconds - authDateSeconds > maxAge) throw new InitDataError('expired');

  return {
    user: parseUser(params.get('user')),
    authDate: new Date(authDateSeconds * 1000),
    queryId: optionalString(params.get('query_id')),
    startParam: optionalString(params.get('start_param')),
  };
}
