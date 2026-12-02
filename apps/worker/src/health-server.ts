import { createServer, type Server } from 'node:http';

export type Probe = () => Promise<void>;

export interface HealthServerOptions {
  version: string;
  probes: Record<string, Probe>;
  timeoutMs?: number;
}

async function runProbe(probe: Probe, timeoutMs: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      probe(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { status: 'up' as const };
  } catch (err) {
    return { status: 'down' as const, error: err instanceof Error ? err.message : 'unknown error' };
  } finally {
    clearTimeout(timer);
  }
}

/** Internal-only HTTP endpoint for Docker healthchecks (not exposed via Caddy). */
export function createHealthServer({
  version,
  probes,
  timeoutMs = 2_000,
}: HealthServerOptions): Server {
  const startedAt = Date.now();
  return createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    if (req.url === '/health') {
      return send(200, {
        status: 'ok',
        service: 'worker',
        version,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      });
    }
    if (req.url === '/ready') {
      void Promise.all(
        Object.entries(probes).map(
          async ([name, p]) => [name, await runProbe(p, timeoutMs)] as const,
        ),
      ).then((entries) => {
        const ready = entries.every(([, c]) => c.status === 'up');
        send(ready ? 200 : 503, {
          status: ready ? 'ready' : 'not_ready',
          checks: Object.fromEntries(entries),
        });
      });
      return;
    }
    send(404, { error: 'not_found' });
  });
}
