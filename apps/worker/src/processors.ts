import type { Logger } from '@avp/observability';
import type { AnyJobPayload, JobName, QueueName } from '@avp/queue';
import { UnrecoverableError, type Job, type Processor } from 'bullmq';

/**
 * Phase 2: queues are wired but no handlers exist yet. Unknown/unimplemented jobs fail
 * permanently (no retries) instead of being silently acknowledged, so nothing is lost
 * or double-processed when real handlers arrive (Phase 4–5).
 */
export function notImplementedProcessor<Q extends QueueName>(
  queue: Q,
  logger: Logger,
): Processor<AnyJobPayload<Q>, unknown, JobName<Q>> {
  return async (job: Job<AnyJobPayload<Q>, unknown, JobName<Q>>) => {
    logger.warn(
      { queue, jobId: job.id, jobName: job.name, correlationId: job.data.correlationId },
      'job handler not implemented yet',
    );
    throw new UnrecoverableError(`handler for ${queue}:${job.name} is not implemented`);
  };
}
