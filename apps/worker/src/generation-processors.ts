import type { TelegramApi } from '@avp/bot';
import {
  deliverVideo,
  finalizeGeneration,
  notifyUser,
  pollGeneration,
  submitGeneration,
  type DeliveryDeps,
  type RunDeps,
  type RunQueue,
} from '@avp/generations';
import type { AnyJobPayload, GenerationJobs, JobName, TypedQueue } from '@avp/queue';
import { jobIds } from '@avp/queue';
import { UnrecoverableError, type Job, type Processor } from 'bullmq';

/** RunQueue on BullMQ. Job ids are deterministic, so re-enqueueing the same step is harmless. */
export function createBullRunQueue(queues: {
  generation: TypedQueue<'generation'>;
  delivery: TypedQueue<'delivery'>;
}): RunQueue {
  return {
    async enqueuePoll(p) {
      await queues.generation.add(
        'poll',
        {
          generationId: p.generationId,
          providerJobId: p.providerJobId,
          pollNumber: p.pollNumber,
          correlationId: p.correlationId,
        },
        { jobId: jobIds.poll(p.generationId, p.pollNumber), delay: p.delayMs },
      );
    },
    async enqueueFinalize(p) {
      await queues.generation.add(
        'finalize',
        {
          generationId: p.generationId,
          providerJobId: p.providerJobId,
          correlationId: p.correlationId,
        },
        { jobId: jobIds.finalize(p.generationId) },
      );
    },
    async enqueueDeliver(p) {
      await queues.delivery.add(
        'telegram.sendVideo',
        { generationId: p.generationId, correlationId: p.correlationId },
        { jobId: jobIds.deliver(p.generationId) },
      );
    },
    async enqueueNotify(p) {
      await queues.delivery.add(
        'telegram.notify',
        {
          userId: p.userId,
          template: p.template,
          generationId: p.generationId,
          correlationId: p.correlationId,
        },
        { jobId: jobIds.notify(p.generationId, p.template) },
      );
    },
  };
}

const isLastAttempt = (job: Job): boolean => job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

export function createGenerationProcessor(
  deps: RunDeps,
): Processor<AnyJobPayload<'generation'>, unknown, JobName<'generation'>> {
  return async (job) => {
    const base = { correlationId: job.data.correlationId, isLastAttempt: isLastAttempt(job) };
    switch (job.name) {
      case 'submit': {
        const data = job.data as GenerationJobs['submit'];
        return submitGeneration(deps, { ...base, generationId: data.generationId });
      }
      case 'poll': {
        const data = job.data as GenerationJobs['poll'];
        return pollGeneration(deps, { ...base, ...data });
      }
      case 'finalize': {
        const data = job.data as GenerationJobs['finalize'];
        return finalizeGeneration(deps, { ...base, ...data });
      }
      default:
        throw new UnrecoverableError(`unknown generation job ${String(job.name)}`);
    }
  };
}

/** `telegram` is undefined when TELEGRAM_BOT_TOKEN is not set: delivery then fails loudly. */
export function createDeliveryProcessor(
  deps: Omit<DeliveryDeps, 'telegram'> & { telegram: TelegramApi | undefined },
): Processor<AnyJobPayload<'delivery'>, unknown, JobName<'delivery'>> {
  return async (job) => {
    const { telegram } = deps;
    if (!telegram) throw new UnrecoverableError('TELEGRAM_BOT_TOKEN is not set: cannot deliver');
    const ready: DeliveryDeps = { ...deps, telegram };
    switch (job.name) {
      case 'telegram.sendVideo': {
        const data = job.data as { generationId: string };
        return deliverVideo(ready, data.generationId);
      }
      case 'telegram.notify': {
        const data = job.data as { userId: string; template: string };
        return notifyUser(ready, data.userId, data.template);
      }
      default:
        throw new UnrecoverableError(`unknown delivery job ${String(job.name)}`);
    }
  };
}
