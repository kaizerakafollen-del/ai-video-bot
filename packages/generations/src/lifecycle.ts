import { randomUUID, createHash } from 'node:crypto';
import type { GenerationStatus, PrismaClient } from '@avp/db';
import type { GenerationSettings, VideoProviderAdapter } from '@avp/providers';
import { WalletError, postCapture, postRelease } from '@avp/wallet';
import type { MediaStorage } from './storage.js';
import { ACTIVE_STATUSES } from './view.js';

const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_RETENTION_DAYS = 90;
const DAY_MS = 24 * 3_600_000;

export type NotifyTemplate = 'generation_failed' | 'generation_timed_out';

/** The worker implements this on BullMQ; tests use fakes. */
export interface RunQueue {
  enqueuePoll(p: {
    generationId: string;
    providerJobId: string;
    pollNumber: number;
    delayMs: number;
    correlationId: string;
  }): Promise<void>;
  enqueueFinalize(p: {
    generationId: string;
    providerJobId: string;
    correlationId: string;
  }): Promise<void>;
  enqueueDeliver(p: { generationId: string; correlationId: string }): Promise<void>;
  enqueueNotify(p: {
    userId: string;
    generationId: string;
    template: NotifyTemplate;
    correlationId: string;
  }): Promise<void>;
}

export interface RunLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface RunDeps {
  prisma: PrismaClient;
  provider: VideoProviderAdapter;
  storage: MediaStorage;
  queue: RunQueue;
  logger?: RunLogger;
  now?: () => Date;
}

/** First polls are frequent (videos take minutes), later ones back off. */
export const pollDelayMs = (pollNumber: number): number => (pollNumber <= 10 ? 3_000 : 10_000);

export interface FailureOutcome {
  status: Extract<GenerationStatus, 'FAILED' | 'TIMED_OUT'>;
  errorCode: string;
  message: string;
}

/**
 * Ends an unfinished generation as failed and gives the reserved credits back, atomically.
 * Idempotent: returns false when the generation was already finished (nothing changes).
 */
export async function failGeneration(
  prisma: PrismaClient,
  generationId: string,
  outcome: FailureOutcome,
  now: () => Date = () => new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.generationRequest.updateMany({
      where: { id: generationId, status: { in: ACTIVE_STATUSES } },
      data: {
        status: outcome.status,
        errorCode: outcome.errorCode,
        errorMessage: outcome.message.slice(0, 1000),
        completedAt: now(),
      },
    });
    if (claimed.count === 0) return false;
    try {
      await postRelease(tx, generationId);
    } catch (err) {
      // An already settled hold must not block the status change; anything else rolls back.
      if (!(err instanceof WalletError && err.code === 'HOLD_NOT_ACTIVE')) throw err;
    }
    await tx.providerJob.updateMany({
      where: { generationId, status: { in: ['PENDING', 'SUBMITTED', 'IN_QUEUE', 'IN_PROGRESS'] } },
      data: { status: 'FAILED', lastError: outcome.message.slice(0, 2000), completedAt: now() },
    });
    return true;
  });
}

async function failAndNotify(
  deps: RunDeps,
  generation: { id: string; userId: string },
  outcome: FailureOutcome,
  correlationId: string,
): Promise<void> {
  const changed = await failGeneration(deps.prisma, generation.id, outcome, deps.now);
  if (!changed) return;
  deps.logger?.warn(
    { generationId: generation.id, errorCode: outcome.errorCode },
    'generation failed, credits released',
  );
  await deps.queue.enqueueNotify({
    userId: generation.userId,
    generationId: generation.id,
    template: outcome.status === 'TIMED_OUT' ? 'generation_timed_out' : 'generation_failed',
    correlationId,
  });
}

export interface StepParams {
  generationId: string;
  correlationId: string;
  /** True on the last BullMQ attempt: a step that still fails then ends the generation. */
  isLastAttempt?: boolean;
}

export type StepResult = 'done' | 'skipped';

/** Hands a reserved generation to the provider and schedules polling. */
export async function submitGeneration(deps: RunDeps, params: StepParams): Promise<StepResult> {
  const { prisma, provider, storage } = deps;
  const generation = await prisma.generationRequest.findUnique({
    where: { id: params.generationId },
    include: {
      model: true,
      quote: true,
      inputs: { include: { asset: true } },
      providerJobs: true,
    },
  });
  if (!generation || !['RESERVED', 'QUEUED', 'SUBMITTED'].includes(generation.status)) {
    return 'skipped';
  }

  try {
    let job = generation.providerJobs.find((j) => j.attempt === 1);
    if (!job?.providerTaskId) {
      const input = generation.inputs.find((i) => i.inputRole === 'START_IMAGE');
      if (!input) throw new Error('generation has no start image');
      const quoted = generation.quote.settingsJson as {
        prompt?: string;
        durationSeconds?: number;
        effectScene?: string;
      };
      const settings: GenerationSettings = {
        prompt: quoted.prompt ?? '',
        durationSeconds: Number(quoted.durationSeconds),
        startImageUrl: `storage://${input.asset.storageKey}`,
        ...(quoted.effectScene ? { extra: { effectScene: quoted.effectScene } } : {}),
      };
      const model = { modelId: generation.model.modelId, endpoint: generation.model.endpoint };
      const validation = provider.validate(model, settings);
      if (!validation.ok) {
        await failAndNotify(
          deps,
          generation,
          {
            status: 'FAILED',
            errorCode: 'INVALID_SETTINGS',
            message: validation.errors.join('; '),
          },
          params.correlationId,
        );
        return 'done';
      }
      // Make sure the stored photo is still there before paying a provider for it.
      await storage.get(input.asset.storageKey);

      job ??= await prisma.providerJob.create({
        data: { generationId: generation.id, attempt: 1 },
      });
      const submitted = await provider.submit({ model, settings, providerJobId: job.id });
      job = await prisma.providerJob.update({
        where: { id: job.id },
        data: {
          status: 'SUBMITTED',
          providerTaskId: submitted.requestId,
          gatewayRequestId: submitted.gatewayRequestId ?? null,
          statusUrl: submitted.statusUrl ?? null,
          submittedAt: (deps.now ?? (() => new Date()))(),
        },
      });
      await prisma.generationRequest.updateMany({
        where: { id: generation.id, status: { in: ['RESERVED', 'QUEUED'] } },
        data: { status: 'SUBMITTED' },
      });
    }
    await deps.queue.enqueuePoll({
      generationId: generation.id,
      providerJobId: job.id,
      pollNumber: 1,
      delayMs: pollDelayMs(1),
      correlationId: params.correlationId,
    });
    return 'done';
  } catch (err) {
    if (params.isLastAttempt) {
      await failAndNotify(
        deps,
        generation,
        {
          status: 'FAILED',
          errorCode: 'SUBMIT_FAILED',
          message: 'could not submit to the provider',
        },
        params.correlationId,
      );
    }
    throw err;
  }
}

/** One poll of the provider. Never throws on provider errors: the chain must reach the deadline. */
export async function pollGeneration(
  deps: RunDeps,
  params: StepParams & { providerJobId: string; pollNumber: number },
): Promise<StepResult> {
  const { prisma, provider } = deps;
  const now = deps.now ?? (() => new Date());
  const generation = await prisma.generationRequest.findUnique({
    where: { id: params.generationId },
    include: { model: true, providerJobs: { where: { id: params.providerJobId } } },
  });
  if (!generation || !['SUBMITTED', 'PROCESSING'].includes(generation.status)) return 'skipped';
  const job = generation.providerJobs[0];
  if (!job?.providerTaskId) return 'skipped';
  const ref = {
    model: { modelId: generation.model.modelId, endpoint: generation.model.endpoint },
    requestId: job.providerTaskId,
  };

  if (generation.deadlineAt && now() > generation.deadlineAt) {
    await provider.cancel?.(ref).catch(() => undefined);
    await failAndNotify(
      deps,
      generation,
      {
        status: 'TIMED_OUT',
        errorCode: 'TIMED_OUT',
        message: 'the provider did not finish in time',
      },
      params.correlationId,
    );
    return 'done';
  }

  let status: Awaited<ReturnType<VideoProviderAdapter['getStatus']>> | undefined;
  try {
    status = await provider.getStatus(ref);
  } catch (err) {
    deps.logger?.warn(
      { generationId: generation.id, err: err instanceof Error ? err.message : 'unknown' },
      'provider status check failed, will retry',
    );
  }

  if (status === 'COMPLETED') {
    await deps.queue.enqueueFinalize({
      generationId: generation.id,
      providerJobId: job.id,
      correlationId: params.correlationId,
    });
    return 'done';
  }
  if (status === 'FAILED') {
    await failAndNotify(
      deps,
      generation,
      {
        status: 'FAILED',
        errorCode: 'PROVIDER_FAILED',
        message: 'the provider reported a failure',
      },
      params.correlationId,
    );
    return 'done';
  }

  if (status) {
    await prisma.providerJob.update({
      where: { id: job.id },
      data: { status: status === 'IN_QUEUE' ? 'IN_QUEUE' : 'IN_PROGRESS', providerStatus: status },
    });
    await prisma.generationRequest.updateMany({
      where: { id: generation.id, status: 'SUBMITTED' },
      data: { status: 'PROCESSING' },
    });
  }
  await deps.queue.enqueuePoll({
    generationId: generation.id,
    providerJobId: job.id,
    pollNumber: params.pollNumber + 1,
    delayMs: pollDelayMs(params.pollNumber + 1),
    correlationId: params.correlationId,
  });
  return 'done';
}

/** Downloads the finished video, stores it, spends the reserved credits and queues delivery. */
export async function finalizeGeneration(
  deps: RunDeps,
  params: StepParams & { providerJobId: string },
): Promise<StepResult> {
  const { prisma, provider, storage } = deps;
  const now = deps.now ?? (() => new Date());
  const generation = await prisma.generationRequest.findUnique({
    where: { id: params.generationId },
    include: { model: true, providerJobs: { where: { id: params.providerJobId } } },
  });
  if (!generation) return 'skipped';
  if (generation.status === 'SUCCEEDED') {
    // A retry after the commit: make sure delivery is queued, nothing else.
    await deps.queue.enqueueDeliver({
      generationId: generation.id,
      correlationId: params.correlationId,
    });
    return 'skipped';
  }
  if (!['SUBMITTED', 'PROCESSING'].includes(generation.status)) return 'skipped';
  const job = generation.providerJobs[0];
  if (!job?.providerTaskId) return 'skipped';

  try {
    const result = await provider.getResult({
      model: { modelId: generation.model.modelId, endpoint: generation.model.endpoint },
      requestId: job.providerTaskId,
    });
    const video = await provider.download(result);
    if (video.bytes.byteLength === 0 || video.bytes.byteLength > MAX_VIDEO_BYTES) {
      throw new Error('downloaded video has an invalid size');
    }
    if (!video.contentType.startsWith('video/')) throw new Error('downloaded file is not a video');

    const storageKey = `videos/${generation.userId}/${generation.id}.mp4`;
    await storage.put(storageKey, video.bytes);

    const committed = await prisma.$transaction(async (tx) => {
      const claimed = await tx.generationRequest.updateMany({
        where: { id: generation.id, status: { in: ['SUBMITTED', 'PROCESSING'] } },
        data: {
          status: 'SUCCEEDED',
          capturedCredits: generation.reservedCredits,
          providerCostActualMicros: generation.providerCostEstimateMicros,
          completedAt: now(),
        },
      });
      if (claimed.count === 0) return false;
      const assetId = randomUUID();
      await tx.asset.create({
        data: {
          id: assetId,
          userId: generation.userId,
          storageKey,
          mediaType: 'VIDEO',
          mimeType: video.contentType,
          sizeBytes: BigInt(video.bytes.byteLength),
          checksumSha256: createHash('sha256').update(video.bytes).digest('hex'),
          status: 'VALIDATED',
          retentionUntil: new Date(now().getTime() + VIDEO_RETENTION_DAYS * DAY_MS),
        },
      });
      await tx.generationOutput.create({
        data: {
          generationId: generation.id,
          assetId,
          storageKey,
          mimeType: video.contentType,
          sizeBytes: BigInt(video.bytes.byteLength),
        },
      });
      await postCapture(tx, generation.id);
      await tx.providerJob.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', providerStatus: 'COMPLETED', completedAt: now() },
      });
      return true;
    });
    if (committed) {
      deps.logger?.info({ generationId: generation.id }, 'generation succeeded, credits captured');
    }
    await deps.queue.enqueueDeliver({
      generationId: generation.id,
      correlationId: params.correlationId,
    });
    return 'done';
  } catch (err) {
    if (params.isLastAttempt) {
      await failAndNotify(
        deps,
        generation,
        { status: 'FAILED', errorCode: 'FINALIZE_FAILED', message: 'could not fetch the result' },
        params.correlationId,
      );
    }
    throw err;
  }
}
