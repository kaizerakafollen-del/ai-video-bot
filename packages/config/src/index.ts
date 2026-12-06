import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const port = z.coerce.number().int().min(1).max(65535);

const optionalSecret = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_PRETTY: booleanFromEnv,
    APP_VERSION: z.string().default('0.0.0-dev'),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    API_HOST: z.string().default('0.0.0.0'),
    API_PORT: port.default(3000),
    WORKER_HEALTH_PORT: port.default(3001),
    PUBLIC_BASE_URL: z.url().default('http://localhost'),
    TRUST_PROXY: booleanFromEnv,

    TELEGRAM_BOT_TOKEN: optionalSecret,
    TELEGRAM_WEBHOOK_SECRET: optionalSecret,

    PROVIDER_MODE: z.enum(['mock', 'fal']).default('mock'),
    ALLOW_PAID_PROVIDER_CALLS: booleanFromEnv,
    FAL_KEY: optionalSecret,
    /** Directory for uploaded photos and generated videos (a shared volume for api and worker). */
    STORAGE_DIR: z.string().trim().min(1).default('./.data/media'),
    MOCK_PROVIDER_LATENCY_MS: z.coerce.number().int().min(0).default(5000),

    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(15000),
  })
  .superRefine((env, ctx) => {
    if (env.PROVIDER_MODE === 'fal') {
      if (!env.ALLOW_PAID_PROVIDER_CALLS) {
        ctx.addIssue({
          code: 'custom',
          path: ['ALLOW_PAID_PROVIDER_CALLS'],
          message: 'PROVIDER_MODE=fal requires explicit ALLOW_PAID_PROVIDER_CALLS=true',
        });
      }
      if (!env.FAL_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['FAL_KEY'],
          message: 'PROVIDER_MODE=fal requires FAL_KEY',
        });
      }
    }
  });

export type AppConfig = Readonly<z.infer<typeof envSchema>>;

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Validates environment variables once at startup. Throws ConfigError listing
 * offending keys only — values are never included, so secrets cannot leak into logs.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return Object.freeze(result.data);
}
