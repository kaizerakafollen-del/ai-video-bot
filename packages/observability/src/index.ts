import { randomUUID } from 'node:crypto';
import { pino, type Logger, type LoggerOptions } from 'pino';

export type { Logger } from 'pino';

/** Paths never written to logs (ТЗ §11, docs/SECURITY.md). */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-telegram-bot-api-secret-token"]',
  'req.headers["x-telegram-init-data"]',
  'headers.authorization',
  'initData',
  '*.initData',
  'token',
  '*.token',
  'password',
  '*.password',
  'secret',
  '*.secret',
  'apiKey',
  '*.apiKey',
  'FAL_KEY',
  '*.FAL_KEY',
  'TELEGRAM_BOT_TOKEN',
  '*.TELEGRAM_BOT_TOKEN',
  'DATABASE_URL',
  '*.DATABASE_URL',
  'REDIS_URL',
  '*.REDIS_URL',
  'prompt',
  '*.prompt',
];

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  pretty?: boolean;
}

export function loggerOptions({ service, level = 'info', pretty = false }: CreateLoggerOptions) {
  const options: LoggerOptions = {
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  };
  if (pretty) {
    options.transport = { target: 'pino-pretty', options: { colorize: true } };
  }
  return options;
}

export function createLogger(opts: CreateLoggerOptions): Logger {
  return pino(loggerOptions(opts));
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,128}$/;

/** Accepts a well-formed incoming x-request-id, otherwise generates a new UUID. */
export function resolveRequestId(incoming: string | string[] | undefined): string {
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  return value && REQUEST_ID_RE.test(value) ? value : randomUUID();
}
