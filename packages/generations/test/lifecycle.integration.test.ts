/**
 * Integration tests of the whole generation chain against a REAL Postgres (migrations applied and
 * seed run: the enabled `mock-i2v-v1` model must exist), with the mock provider, a temp-dir storage
 * and fake queue / Telegram. See packages/wallet/test/holds.integration.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPrismaClient } from '@avp/db';
import { createMockProvider } from '@avp/providers';
import { createWalletService } from '@avp/wallet';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GenerationError,
  createGenerationsService,
  createLocalStorage,
  deliverVideo,
  finalizeGeneration,
  notifyUser,
  pollGeneration,
  submitGeneration,
  type GenerationsService,
  type RunDeps,
  type RunQueue,
  type TelegramSender,
} from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 30 });
const wallet = createWalletService(prisma);

let dir: string;
let storage: ReturnType<typeof createLocalStorage>;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'avp-gen-'));
  storage = createLocalStorage(dir);
});
afterAll(async () => {
  await prisma.$disconnect();
  await rm(dir, { recursive: true, force: true });
});

/** Records what the worker would enqueue; the test drives each step by hand. */
function fakeQueue() {
  const calls = {
    submit: [] as string[],
    poll: [] as { generationId: string; providerJobId: string; pollNumber: number }[],
    finalize: [] as { generationId: string; providerJobId: string }[],
    deliver: [] as string[],
    notify: [] as { userId: string; template: string }[],
  };
  const queue: RunQueue = {
    async enqueuePoll(p) {
      calls.poll.push(p);
    },
    async enqueueFinalize(p) {
      calls.finalize.push(p);
    },
    async enqueueDeliver(p) {
      calls.deliver.push(p.generationId);
    },
    async enqueueNotify(p) {
      calls.notify.push(p);
    },
  };
  return { calls, queue };
}

function fakeTelegram() {
  const sent = {
    videos: [] as { chatId: number; bytes: number; contentType: string }[],
    messages: [] as { chatId: number; text: string }[],
  };
  const telegram: TelegramSender = {
    async sendVideo(chatId, video) {
      sent.videos.push({ chatId, bytes: video.bytes.byteLength, contentType: video.contentType });
      return { fileId: `file-${sent.videos.length}` };
    },
    async sendMessage(chatId, text) {
      sent.messages.push({ chatId, text });
    },
  };
  return { sent, telegram };
}

const PNG_BYTES = (() => {
  const bytes = new Uint8Array(300);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
})();

interface Harness {
  service: GenerationsService;
  run: RunDeps;
  queue: ReturnType<typeof fakeQueue>;
  telegram: ReturnType<typeof fakeTelegram>;
  setNow(date: Date): void;
}

function harness(options: { maxActivePerUser?: number; failEnqueue?: boolean } = {}): Harness {
  const queue = fakeQueue();
  const telegram = fakeTelegram();
  let now: Date | undefined;
  const clock = () => now ?? new Date();
  const service = createGenerationsService({
    prisma,
    storage,
    providerKey: 'mock',
    now: clock,
    ...(options.maxActivePerUser ? { maxActivePerUser: options.maxActivePerUser } : {}),
    queue: {
      async enqueueSubmit(generationId) {
        if (options.failEnqueue) throw new Error('redis is down');
        queue.calls.submit.push(generationId);
      },
    },
  });
  const run: RunDeps = {
    prisma,
    storage,
    queue: queue.queue,
    provider: createMockProvider({ latencyMs: 0 }),
    now: clock,
  };
  return {
    service,
    run,
    queue,
    telegram,
    setNow: (date) => {
      now = date;
    },
  };
}

async function newUser(credits: bigint) {
  const user = await prisma.user.create({ data: {} });
  await prisma.walletAccount.create({ data: { kind: 'USER', userId: user.id } });
  const telegramId = BigInt(Math.floor(Math.random() * 1e12) + 1e12);
  await prisma.telegramAccount.create({ data: { userId: user.id, telegramId } });
  if (credits > 0n) await wallet.topup({ userId: user.id, credits, chargeId: randomUUID() });
  return { userId: user.id, chatId: Number(telegramId) };
}

const balance = (userId: string) => wallet.getBalance(userId);

async function upload(h: Harness, userId: string) {
  return (await h.service.uploadImage(userId, PNG_BYTES)).assetId;
}

async function createOne(
  h: Harness,
  userId: string,
  overrides: {
    prompt?: string;
    durationSeconds?: number;
    requestId?: string;
    assetId?: string;
  } = {},
) {
  const assetId = overrides.assetId ?? (await upload(h, userId));
  return h.service.create(
    userId,
    {
      assetId,
      durationSeconds: overrides.durationSeconds ?? 5,
      requestId: overrides.requestId ?? randomUUID(),
      ...(overrides.prompt !== undefined ? { prompt: overrides.prompt } : {}),
    },
    'test-correlation',
  );
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    return err instanceof GenerationError ? err.code : `OTHER:${String(err)}`;
  }
  return 'NO_ERROR';
}

/** submit → poll → (finalize | fail), the way the worker would chain the steps. */
async function runUntilFinished(h: Harness, generationId: string) {
  const step = { generationId, correlationId: 'test-correlation' };
  expect(await submitGeneration(h.run, step)).toBe('done');
  const poll = h.queue.calls.poll.at(-1)!;
  expect(poll.generationId).toBe(generationId);
  await pollGeneration(h.run, { ...step, providerJobId: poll.providerJobId, pollNumber: 1 });
  const finalize = h.queue.calls.finalize.find((f) => f.generationId === generationId);
  if (finalize) await finalizeGeneration(h.run, { ...step, providerJobId: finalize.providerJobId });
}

describe('model catalogue and uploads', () => {
  it('offers the seeded mock model with prices per duration', async () => {
    const h = harness();
    const models = await h.service.listModels();
    const mock = models.find((m) => m.modelId === 'mock-i2v-v1');
    expect(mock?.durations).toEqual([5, 10]);
    expect(mock?.prices).toEqual({ '5': 100, '10': 200 });
  });

  it('stores a validated photo and refuses non-images', async () => {
    const h = harness();
    const { userId } = await newUser(0n);
    const { assetId } = await h.service.uploadImage(userId, PNG_BYTES);
    const asset = await prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
    expect(asset).toMatchObject({ status: 'VALIDATED', mimeType: 'image/png', userId });
    expect(asset.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await storage.get(asset.storageKey)).byteLength).toBe(PNG_BYTES.byteLength);

    expect(await codeOf(h.service.uploadImage(userId, new Uint8Array(500)))).toBe('INVALID_IMAGE');
  });
});

describe('create', () => {
  it('reserves the price and queues the job', async () => {
    const h = harness();
    const { userId } = await newUser(150n);
    const view = await createOne(h, userId, { prompt: '  hello  ' });
    expect(view).toMatchObject({ status: 'PROCESSING', priceCredits: 100, durationSeconds: 5 });
    expect(await balance(userId)).toEqual({ available: 50n, reserved: 100n });
    expect(h.queue.calls.submit).toEqual([view.id]);
    const stored = await prisma.generationRequest.findUniqueOrThrow({ where: { id: view.id } });
    expect(stored).toMatchObject({ status: 'RESERVED', promptOriginal: 'hello' });
  });

  it('is idempotent: the same request id never creates or charges twice', async () => {
    const h = harness();
    const { userId } = await newUser(300n);
    const assetId = await upload(h, userId);
    const requestId = randomUUID();
    const first = await createOne(h, userId, { assetId, requestId });
    const second = await createOne(h, userId, { assetId, requestId });
    expect(second.id).toBe(first.id);
    expect(await balance(userId)).toEqual({ available: 200n, reserved: 100n });
    expect(h.queue.calls.submit).toEqual([first.id]);
  });

  it('refuses when credits are not enough and leaves nothing behind', async () => {
    const h = harness();
    const { userId } = await newUser(99n);
    expect(await codeOf(createOne(h, userId))).toBe('INSUFFICIENT_FUNDS');
    expect(await balance(userId)).toEqual({ available: 99n, reserved: 0n });
    expect(await prisma.generationRequest.count({ where: { userId } })).toBe(0);
    expect(h.queue.calls.submit).toEqual([]);
  });

  it('prices by duration and rejects unsupported durations', async () => {
    const h = harness();
    const { userId } = await newUser(500n);
    const ten = await createOne(h, userId, { durationSeconds: 10 });
    expect(ten.priceCredits).toBe(200);
    expect(await balance(userId)).toEqual({ available: 300n, reserved: 200n });
    expect(await codeOf(createOne(h, userId, { durationSeconds: 7 }))).toBe('INVALID_DURATION');
  });

  it("does not accept another user's photo", async () => {
    const h = harness();
    const owner = await newUser(0n);
    const other = await newUser(200n);
    const assetId = await upload(h, owner.userId);
    expect(await codeOf(createOne(h, other.userId, { assetId }))).toBe('ASSET_NOT_FOUND');
    expect(await balance(other.userId)).toEqual({ available: 200n, reserved: 0n });
  });

  it('limits unfinished generations per user, even under parallel requests', async () => {
    const h = harness({ maxActivePerUser: 2 });
    const { userId } = await newUser(1000n);
    const assets = await Promise.all([1, 2, 3, 4, 5].map(() => upload(h, userId)));
    const results = await Promise.all(
      assets.map((assetId) => codeOf(createOne(h, userId, { assetId }))),
    );
    expect(results.filter((r) => r === 'NO_ERROR')).toHaveLength(2);
    expect(results.filter((r) => r === 'TOO_MANY_ACTIVE')).toHaveLength(3);
    expect(await balance(userId)).toEqual({ available: 800n, reserved: 200n });
  });

  it('never reserves more than the user has under parallel requests', async () => {
    const h = harness({ maxActivePerUser: 5 });
    const { userId } = await newUser(100n);
    const assets = await Promise.all([1, 2, 3].map(() => upload(h, userId)));
    const results = await Promise.all(
      assets.map((assetId) => codeOf(createOne(h, userId, { assetId }))),
    );
    expect(results.filter((r) => r === 'NO_ERROR')).toHaveLength(1);
    expect(results.filter((r) => r === 'INSUFFICIENT_FUNDS')).toHaveLength(2);
    expect(await balance(userId)).toEqual({ available: 0n, reserved: 100n });
  });

  it('gives the credits back at once when the queue is down', async () => {
    const h = harness({ failEnqueue: true });
    const { userId } = await newUser(100n);
    expect(await codeOf(createOne(h, userId))).toBe('ENQUEUE_FAILED');
    expect(await balance(userId)).toEqual({ available: 100n, reserved: 0n });
    const [row] = await prisma.generationRequest.findMany({ where: { userId } });
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'ENQUEUE_FAILED' });
  });

  it('shows a generation only to its owner', async () => {
    const h = harness();
    const owner = await newUser(100n);
    const other = await newUser(0n);
    const view = await createOne(h, owner.userId);
    expect((await h.service.get(owner.userId, view.id)).id).toBe(view.id);
    expect(await codeOf(h.service.get(other.userId, view.id))).toBe('GENERATION_NOT_FOUND');
    expect(await h.service.list(other.userId)).toEqual([]);
    expect((await h.service.list(owner.userId)).map((g) => g.id)).toEqual([view.id]);
  });
});

describe('templates', () => {
  it('lists the enabled catalogue with prices from the effects model', async () => {
    const h = harness();
    const templates = await h.service.listTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(10);
    const dance = templates.find((t) => t.slug === 'bouncy_dance');
    expect(dance).toMatchObject({
      category: 'dance',
      trending: true,
      durations: [5, 10],
      prices: { '5': 215, '10': 430 },
    });
    // Free-form models and the effects model are separate catalogues.
    const models = await h.service.listModels();
    expect(models.map((m) => m.modelId)).toEqual(['mock-i2v-v1']);
  });

  it('creates a generation from a template: effect scene goes to the provider, price from the template model', async () => {
    const h = harness();
    const { userId } = await newUser(300n);
    const assetId = await upload(h, userId);
    const view = await h.service.create(
      userId,
      {
        assetId,
        durationSeconds: 5,
        requestId: randomUUID(),
        templateSlug: 'bouncy_dance',
        prompt: 'ignored [fail]',
      },
      'test-correlation',
    );
    expect(view.priceCredits).toBe(215);
    expect(await balance(userId)).toEqual({ available: 85n, reserved: 215n });
    const row = await prisma.generationRequest.findUniqueOrThrow({
      where: { id: view.id },
      include: { quote: true, model: true },
    });
    expect(row.model.modelId).toBe('mock-effects-v1');
    expect(row.promptOriginal).toBeNull();
    expect(row.quote.settingsJson).toMatchObject({
      templateSlug: 'bouncy_dance',
      effectScene: 'bouncy_dance',
      prompt: '',
    });

    // The free-form prompt is ignored for templates, so the [fail] marker does not apply.
    await runUntilFinished(h, view.id);
    expect(await h.service.get(userId, view.id)).toMatchObject({ status: 'DONE' });
    expect(await balance(userId)).toEqual({ available: 85n, reserved: 0n });
  });

  it('passes the effect scene to the provider', async () => {
    const h = harness();
    const seen: unknown[] = [];
    const original = h.run.provider.submit.bind(h.run.provider);
    h.run.provider.submit = async (input) => {
      seen.push(input.settings.extra);
      return original(input);
    };
    const { userId } = await newUser(300n);
    const assetId = await upload(h, userId);
    const templated = await h.service.create(
      userId,
      { assetId, durationSeconds: 5, requestId: randomUUID(), templateSlug: 'poping' },
      'c',
    );
    await submitGeneration(h.run, { generationId: templated.id, correlationId: 'c' });
    expect(seen).toEqual([{ effectScene: 'poping' }]);
  });

  it('rejects an unknown or disabled template without charging', async () => {
    const h = harness();
    const { userId } = await newUser(200n);
    const assetId = await upload(h, userId);
    const attempt = (templateSlug: string) =>
      codeOf(
        h.service.create(
          userId,
          { assetId, durationSeconds: 5, requestId: randomUUID(), templateSlug },
          'c',
        ),
      );
    expect(await attempt('does_not_exist')).toBe('TEMPLATE_NOT_FOUND');

    await prisma.videoTemplate.update({ where: { slug: 'black_wings' }, data: { enabled: false } });
    try {
      expect(await attempt('black_wings')).toBe('TEMPLATE_NOT_FOUND');
      expect((await h.service.listTemplates()).some((t) => t.slug === 'black_wings')).toBe(false);
    } finally {
      await prisma.videoTemplate.update({
        where: { slug: 'black_wings' },
        data: { enabled: true },
      });
    }
    expect(await balance(userId)).toEqual({ available: 200n, reserved: 0n });
  });

  it('rejects a duration the template model does not support', async () => {
    const h = harness();
    const { userId } = await newUser(200n);
    const assetId = await upload(h, userId);
    expect(
      await codeOf(
        h.service.create(
          userId,
          { assetId, durationSeconds: 7, requestId: randomUUID(), templateSlug: 'poping' },
          'c',
        ),
      ),
    ).toBe('INVALID_DURATION');
  });
});

describe('saved references (Мой референс)', () => {
  it('saves up to 3 photos, keeps them without a retention date, rejects the 4th', async () => {
    const h = harness();
    const { userId } = await newUser(0n);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const ref = await h.service.addReference(userId, await upload(h, userId));
      ids.push(ref.id);
      const asset = await prisma.asset.findUniqueOrThrow({ where: { id: ref.assetId } });
      expect(asset.retentionUntil).toBeNull();
    }
    await expect(h.service.addReference(userId, await upload(h, userId))).rejects.toMatchObject({
      code: 'REFERENCE_LIMIT',
    });
    expect((await h.service.listReferences(userId)).map((r) => r.id)).toEqual(ids);
  });

  it('adding the same photo twice returns the same reference', async () => {
    const h = harness();
    const { userId } = await newUser(0n);
    const assetId = await upload(h, userId);
    const first = await h.service.addReference(userId, assetId);
    const again = await h.service.addReference(userId, assetId);
    expect(again.id).toBe(first.id);
    expect(await h.service.listReferences(userId)).toHaveLength(1);
  });

  it("does not accept another user's photo and does not show it", async () => {
    const h = harness();
    const owner = await newUser(0n);
    const other = await newUser(0n);
    const assetId = await upload(h, owner.userId);
    await expect(h.service.addReference(other.userId, assetId)).rejects.toMatchObject({
      code: 'ASSET_NOT_FOUND',
    });
    const ref = await h.service.addReference(owner.userId, assetId);
    await expect(h.service.getReferenceImage(other.userId, ref.id)).rejects.toMatchObject({
      code: 'REFERENCE_NOT_FOUND',
    });
    await expect(h.service.removeReference(other.userId, ref.id)).rejects.toMatchObject({
      code: 'REFERENCE_NOT_FOUND',
    });
    expect(await h.service.listReferences(other.userId)).toEqual([]);
  });

  it('returns the saved photo bytes and its type', async () => {
    const h = harness();
    const { userId } = await newUser(0n);
    const ref = await h.service.addReference(userId, await upload(h, userId));
    const image = await h.service.getReferenceImage(userId, ref.id);
    expect(image.mimeType).toBe('image/png');
    expect(image.bytes.byteLength).toBe(PNG_BYTES.byteLength);
  });

  it('a saved photo is used as the input of a video', async () => {
    const h = harness();
    const { userId } = await newUser(300n);
    const ref = await h.service.addReference(userId, await upload(h, userId));
    const g = await createOne(h, userId, { assetId: ref.assetId });
    expect(g.status).toBe('PROCESSING');
  });

  it('removing an unused reference deletes the photo; a used one keeps the 30-day rule', async () => {
    const h = harness();
    const { userId } = await newUser(300n);
    const unused = await h.service.addReference(userId, await upload(h, userId));
    const unusedAsset = await prisma.asset.findUniqueOrThrow({ where: { id: unused.assetId } });
    await h.service.removeReference(userId, unused.id);
    const gone = await prisma.asset.findUniqueOrThrow({ where: { id: unused.assetId } });
    expect(gone.status).toBe('DELETED');
    await expect(storage.get(unusedAsset.storageKey)).rejects.toThrow();

    const used = await h.service.addReference(userId, await upload(h, userId));
    await createOne(h, userId, { assetId: used.assetId });
    await h.service.removeReference(userId, used.id);
    const kept = await prisma.asset.findUniqueOrThrow({ where: { id: used.assetId } });
    expect(kept.status).toBe('VALIDATED');
    expect(kept.retentionUntil).not.toBeNull();
    expect(await h.service.listReferences(userId)).toEqual([]);
  });
});

describe('the full chain on the mock provider', () => {
  it('success: captures the credits and delivers the video once', async () => {
    const h = harness();
    const { userId, chatId } = await newUser(100n);
    const view = await createOne(h, userId);

    await runUntilFinished(h, view.id);

    expect(await balance(userId)).toEqual({ available: 0n, reserved: 0n });
    expect(await h.service.get(userId, view.id)).toMatchObject({ status: 'DONE' });
    const row = await prisma.generationRequest.findUniqueOrThrow({
      where: { id: view.id },
      include: { outputs: true, providerJobs: true },
    });
    expect(row).toMatchObject({ status: 'SUCCEEDED', capturedCredits: 100n });
    expect(row.outputs).toHaveLength(1);
    expect(row.providerJobs[0]?.status).toBe('COMPLETED');
    expect(h.queue.calls.deliver).toEqual([view.id]);

    const deps = { prisma, storage, telegram: h.telegram.telegram };
    expect(await deliverVideo(deps, view.id)).toBe('sent');
    expect(h.telegram.sent.videos).toHaveLength(1);
    expect(h.telegram.sent.videos[0]).toMatchObject({ chatId, contentType: 'video/mp4' });
    // A queue retry must not send the same video twice.
    expect(await deliverVideo(deps, view.id)).toBe('skipped');
    expect(h.telegram.sent.videos).toHaveLength(1);
  });

  it('a repeated finalize neither captures twice nor breaks delivery', async () => {
    const h = harness();
    const { userId } = await newUser(100n);
    const view = await createOne(h, userId);
    await runUntilFinished(h, view.id);
    const finalize = h.queue.calls.finalize.find((f) => f.generationId === view.id)!;

    const again = await finalizeGeneration(h.run, {
      generationId: view.id,
      providerJobId: finalize.providerJobId,
      correlationId: 'retry',
    });
    expect(again).toBe('skipped');
    expect(await balance(userId)).toEqual({ available: 0n, reserved: 0n });
    expect(await prisma.generationOutput.count({ where: { generationId: view.id } })).toBe(1);
  });

  it('a repeated submit does not send the job to the provider twice', async () => {
    const h = harness();
    const { userId } = await newUser(100n);
    const view = await createOne(h, userId);
    const step = { generationId: view.id, correlationId: 'c' };
    await submitGeneration(h.run, step);
    await submitGeneration(h.run, step);
    const jobs = await prisma.providerJob.findMany({ where: { generationId: view.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.providerTaskId).toBeTruthy();
  });

  it('provider failure: releases the credits and tells the user', async () => {
    const h = harness();
    const { userId, chatId } = await newUser(100n);
    const view = await createOne(h, userId, { prompt: 'a dog [fail]' });

    await runUntilFinished(h, view.id);

    expect(await balance(userId)).toEqual({ available: 100n, reserved: 0n });
    expect(await h.service.get(userId, view.id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'PROVIDER_FAILED',
    });
    expect(h.queue.calls.notify).toEqual([
      {
        userId,
        generationId: view.id,
        template: 'generation_failed',
        correlationId: 'test-correlation',
      },
    ]);
    expect(h.queue.calls.deliver).toEqual([]);

    const deps = { prisma, storage, telegram: h.telegram.telegram };
    expect(await notifyUser(deps, userId, 'generation_failed')).toBe('sent');
    expect(h.telegram.sent.messages).toHaveLength(1);
    expect(h.telegram.sent.messages[0]?.chatId).toBe(chatId);
    expect(await notifyUser(deps, userId, 'unknown_template')).toBe('skipped');
  });

  it('timeout: ends as TIMED_OUT and releases the credits', async () => {
    const h = harness();
    const { userId } = await newUser(100n);
    const view = await createOne(h, userId);
    const step = { generationId: view.id, correlationId: 'c' };
    await submitGeneration(h.run, step);
    const poll = h.queue.calls.poll.at(-1)!;

    h.setNow(new Date(Date.now() + 2 * 3_600_000));
    await pollGeneration(h.run, { ...step, providerJobId: poll.providerJobId, pollNumber: 3 });

    expect(await balance(userId)).toEqual({ available: 100n, reserved: 0n });
    const row = await prisma.generationRequest.findUniqueOrThrow({ where: { id: view.id } });
    expect(row).toMatchObject({ status: 'TIMED_OUT', errorCode: 'TIMED_OUT' });
    expect(h.queue.calls.notify[0]?.template).toBe('generation_timed_out');
    expect((await h.service.get(userId, view.id)).status).toBe('FAILED');
  });

  it('a step that fails on its last attempt ends the generation and releases the credits', async () => {
    const h = harness();
    const { userId } = await newUser(100n);
    const view = await createOne(h, userId);
    // Remove the stored photo: submit cannot read it any more.
    const input = await prisma.generationInput.findFirstOrThrow({
      where: { generationId: view.id },
      include: { asset: true },
    });
    await storage.delete(input.asset.storageKey);

    const step = { generationId: view.id, correlationId: 'c' };
    await expect(submitGeneration(h.run, step)).rejects.toThrow();
    expect(await balance(userId)).toEqual({ available: 0n, reserved: 100n });

    await expect(submitGeneration(h.run, { ...step, isLastAttempt: true })).rejects.toThrow();
    expect(await balance(userId)).toEqual({ available: 100n, reserved: 0n });
    const row = await prisma.generationRequest.findUniqueOrThrow({ where: { id: view.id } });
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'SUBMIT_FAILED' });
  });

  it('steps for a finished generation are skipped', async () => {
    const h = harness();
    const { userId } = await newUser(100n);
    const view = await createOne(h, userId, { prompt: '[fail]' });
    await runUntilFinished(h, view.id);
    const step = { generationId: view.id, correlationId: 'c' };
    expect(await submitGeneration(h.run, step)).toBe('skipped');
    expect(
      await pollGeneration(h.run, { ...step, providerJobId: randomUUID(), pollNumber: 1 }),
    ).toBe('skipped');
    expect(await balance(userId)).toEqual({ available: 100n, reserved: 0n });
  });
});
