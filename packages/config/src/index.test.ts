import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './index.js';

const base = {
  DATABASE_URL: 'postgresql://app:secret@localhost:5432/app',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadConfig', () => {
  it('applies safe defaults (mock provider, no paid calls)', () => {
    const cfg = loadConfig(base);
    expect(cfg.PROVIDER_MODE).toBe('mock');
    expect(cfg.ALLOW_PAID_PROVIDER_CALLS).toBe(false);
    expect(cfg.API_PORT).toBe(3000);
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it('fails fast on missing required vars without echoing values', () => {
    const err = (() => {
      try {
        loadConfig({ DATABASE_URL: 'mysql://u:topsecret@h/db' });
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ConfigError);
    const message = (err as ConfigError).message;
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('REDIS_URL');
    expect(message).not.toContain('topsecret');
  });

  it('refuses fal mode without explicit paid-call opt-in and key', () => {
    expect(() => loadConfig({ ...base, PROVIDER_MODE: 'fal' })).toThrow(
      /ALLOW_PAID_PROVIDER_CALLS[\s\S]*FAL_KEY/,
    );
    expect(() =>
      loadConfig({
        ...base,
        PROVIDER_MODE: 'fal',
        ALLOW_PAID_PROVIDER_CALLS: 'true',
        FAL_KEY: 'k',
      }),
    ).not.toThrow();
  });

  it('treats empty optional secrets as undefined', () => {
    expect(loadConfig({ ...base, TELEGRAM_BOT_TOKEN: '' }).TELEGRAM_BOT_TOKEN).toBeUndefined();
  });
});
