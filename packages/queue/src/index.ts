import {
  Queue,
  Worker,
  type ConnectionOptions,
  type DefaultJobOptions,
  type Processor,
  type WorkerOptions,
} from 'bullmq';

/** Queue names (docs/ARCHITECTURE.md §6). */
export const QUEUE_NAMES = {
  generation: 'generation',
  delivery: 'delivery',
  maintenance: 'maintenance',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface BasePayload {
  /** x-request-id of the originating HTTP request, propagated into logs. */
  correlationId: string;
}

export interface GenerationJobs {
  submit: BasePayload & { generationId: string };
  /** `pollNumber` counts polls of one provider job (1-based): it picks the delay and the job id. */
  poll: BasePayload & { generationId: string; providerJobId: string; pollNumber: number };
  finalize: BasePayload & { generationId: string; providerJobId: string; webhookEventId?: string };
}

export interface DeliveryJobs {
  'telegram.sendVideo': BasePayload & { generationId: string };
  'telegram.notify': BasePayload & { userId: string; template: string; generationId?: string };
}

export interface MaintenanceJobs {
  'retention.cleanup': BasePayload;
  'wallet.reconcile': BasePayload;
  'holds.expire': BasePayload;
}

export interface QueueJobMap {
  generation: GenerationJobs;
  delivery: DeliveryJobs;
  maintenance: MaintenanceJobs;
}

export type JobName<Q extends QueueName> = keyof QueueJobMap[Q] & string;
export type JobPayload<Q extends QueueName, N extends JobName<Q>> = QueueJobMap[Q][N];
export type AnyJobPayload<Q extends QueueName> = QueueJobMap[Q][JobName<Q>] & BasePayload;

/**
 * Deterministic job ids make enqueueing idempotent (BullMQ drops duplicates).
 * No ':' in ids: BullMQ rejects custom ids that contain it (it uses ':' for repeatable jobs).
 */
export const jobIds = {
  submit: (generationId: string) => `submit-${generationId}`,
  poll: (generationId: string, pollNumber: number) => `poll-${generationId}-${pollNumber}`,
  finalize: (generationId: string) => `finalize-${generationId}`,
  deliver: (generationId: string) => `deliver-${generationId}`,
  notify: (generationId: string, template: string) => `notify-${template}-${generationId}`,
};

export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 3600, count: 10_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * BullMQ requires maxRetriesPerRequest=null for blocking worker connections.
 * Each Queue/Worker gets its own connection built from the URL.
 */
export function redisConnection(url: string): ConnectionOptions {
  return { url, maxRetriesPerRequest: null, enableReadyCheck: true };
}

export type TypedQueue<Q extends QueueName> = Queue<AnyJobPayload<Q>, unknown, JobName<Q>>;

export function createQueue<Q extends QueueName>(name: Q, redisUrl: string): TypedQueue<Q> {
  return new Queue<AnyJobPayload<Q>, unknown, JobName<Q>>(name, {
    connection: redisConnection(redisUrl),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

export function createWorker<Q extends QueueName>(
  name: Q,
  redisUrl: string,
  processor: Processor<AnyJobPayload<Q>, unknown, JobName<Q>>,
  options: Omit<WorkerOptions, 'connection'> = {},
): Worker<AnyJobPayload<Q>, unknown, JobName<Q>> {
  return new Worker<AnyJobPayload<Q>, unknown, JobName<Q>>(name, processor, {
    ...options,
    connection: redisConnection(redisUrl),
  });
}
