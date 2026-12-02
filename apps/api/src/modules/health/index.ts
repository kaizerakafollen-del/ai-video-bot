import type { ReadinessCheck, ReadinessResponse } from '@avp/contracts';
import type { FastifyPluginAsync } from 'fastify';

export type ReadinessProbe = () => Promise<void>;

export interface HealthPluginOptions {
  service: string;
  version: string;
  probes: Record<string, ReadinessProbe>;
  probeTimeoutMs?: number;
}

async function runProbe(probe: ReadinessProbe, timeoutMs: number): Promise<ReadinessCheck> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      probe(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : 'unknown error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkReadiness(
  probes: Record<string, ReadinessProbe>,
  timeoutMs = 2_000,
): Promise<ReadinessResponse> {
  const entries = await Promise.all(
    Object.entries(probes).map(
      async ([name, probe]) => [name, await runProbe(probe, timeoutMs)] as const,
    ),
  );
  const checks = Object.fromEntries(entries);
  const ready = entries.every(([, c]) => c.status === 'up');
  return { status: ready ? 'ready' : 'not_ready', checks };
}

export const healthPlugin: FastifyPluginAsync<HealthPluginOptions> = async (app, opts) => {
  const startedAt = Date.now();

  app.get('/health', { logLevel: 'warn' }, async () => ({
    status: 'ok' as const,
    service: opts.service,
    version: opts.version,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  }));

  app.get('/ready', { logLevel: 'warn' }, async (req, reply) => {
    const result = await checkReadiness(opts.probes, opts.probeTimeoutMs);
    if (result.status === 'ready') return result;
    // Error details (hosts, driver messages) go to logs only — /api/ready is publicly routable.
    req.log.warn({ checks: result.checks }, 'readiness check failed');
    const publicChecks = Object.fromEntries(
      Object.entries(result.checks).map(([name, { status, latencyMs }]) => [
        name,
        { status, latencyMs },
      ]),
    );
    return reply.code(503).send({ status: result.status, checks: publicChecks });
  });
};
