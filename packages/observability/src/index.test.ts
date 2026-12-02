import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { loggerOptions, resolveRequestId } from './index.js';

describe('logger redaction', () => {
  it('redacts secrets, initData and prompts', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const log = pino(loggerOptions({ service: 'test' }), sink);
    log.info({
      req: { headers: { authorization: 'Bearer abc' } },
      initData: 'hash=1',
      prompt: 'p',
    });
    log.info({ cfg: { FAL_KEY: 'fal-secret', DATABASE_URL: 'postgres://u:pw@h/db' } });
    const out = lines.join('');
    expect(out).not.toContain('Bearer abc');
    expect(out).not.toContain('hash=1');
    expect(out).not.toContain('fal-secret');
    expect(out).not.toContain('u:pw');
    expect(out).toContain('"service":"test"');
  });
});

describe('resolveRequestId', () => {
  it('keeps valid ids and replaces malformed ones', () => {
    expect(resolveRequestId('abcdef12-req')).toBe('abcdef12-req');
    expect(resolveRequestId('bad id\n')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
