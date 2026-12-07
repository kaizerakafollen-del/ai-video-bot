import { randomUUID, createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@avp/db';
import { quoteForDuration } from '@avp/pricing';
import { WalletError, lockUserAccount, postHold } from '@avp/wallet';
import { GenerationError } from './errors.js';
import { detectImage } from './images.js';
import { failGeneration } from './lifecycle.js';
import type { MediaStorage } from './storage.js';
import {
  ACTIVE_STATUSES,
  publicStatus,
  type GenerationView,
  type ModelView,
  type ReferenceView,
  type TemplateView,
} from './view.js';

export const MAX_PROMPT_LENGTH = 2500;
/** Documented retention (COMPLIANCE_CHECKLIST): source photos 30 days, videos 90 days. */
export const UPLOAD_RETENTION_DAYS = 30;
/** "Мой референс": saved photos per user. */
export const MAX_REFERENCES = 3;
export const GENERATION_DEADLINE_MS = 30 * 60_000;
const QUOTE_TTL_MS = 15 * 60_000;
const DAY_MS = 24 * 3_600_000;

export interface GenerationQueue {
  enqueueSubmit(generationId: string, correlationId: string): Promise<void>;
}

export interface GenerationsLogger {
  error(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface GenerationsServiceDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  /** PROVIDER_MODE: only models of this gateway are offered and used. */
  providerKey: 'mock' | 'fal';
  queue: GenerationQueue;
  logger?: GenerationsLogger;
  now?: () => Date;
  /** Simultaneous unfinished generations per user. */
  maxActivePerUser?: number;
}

export interface CreateGenerationInput {
  assetId: string;
  prompt?: string | undefined;
  durationSeconds: number;
  modelId?: string | undefined;
  /** A catalogue template (`video_templates.slug`): the price and the effect come from it. */
  templateSlug?: string | undefined;
  /** Client-generated id of this attempt: a retry with the same id returns the same generation. */
  requestId: string;
}

export interface GenerationsService {
  listModels(): Promise<ModelView[]>;
  listTemplates(): Promise<TemplateView[]>;
  uploadImage(userId: string, bytes: Uint8Array): Promise<{ assetId: string }>;
  create(
    userId: string,
    input: CreateGenerationInput,
    correlationId: string,
  ): Promise<GenerationView>;
  get(userId: string, generationId: string): Promise<GenerationView>;
  list(userId: string, limit?: number): Promise<GenerationView[]>;
  listReferences(userId: string): Promise<ReferenceView[]>;
  /** Saves an uploaded photo as a reference (idempotent for the same photo, at most 3 per user). */
  addReference(userId: string, assetId: string): Promise<ReferenceView>;
  /** Removes a reference. The photo itself stays only as long as a generation still needs it. */
  removeReference(userId: string, referenceId: string): Promise<void>;
  /** The bytes of a saved photo for its thumbnail. */
  getReferenceImage(
    userId: string,
    referenceId: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string }>;
}

const generationInclude = {
  quote: { select: { priceCredits: true, settingsJson: true } },
} satisfies Prisma.GenerationRequestInclude;

type GenerationRow = Prisma.GenerationRequestGetPayload<{ include: typeof generationInclude }>;

function toView(row: GenerationRow): GenerationView {
  const settings = row.quote.settingsJson as {
    durationSeconds?: unknown;
    templateSlug?: unknown;
  } | null;
  const duration = typeof settings?.durationSeconds === 'number' ? settings.durationSeconds : 0;
  return {
    id: row.id,
    status: publicStatus(row.status),
    priceCredits: Number(row.quote.priceCredits),
    durationSeconds: duration,
    createdAt: row.createdAt.toISOString(),
    ...(typeof settings?.templateSlug === 'string' ? { templateSlug: settings.templateSlug } : {}),
    ...(publicStatus(row.status) === 'FAILED' && row.errorCode ? { errorCode: row.errorCode } : {}),
  };
}

function toReferenceView(row: { id: string; assetId: string; createdAt: Date }): ReferenceView {
  return { id: row.id, assetId: row.assetId, createdAt: row.createdAt.toISOString() };
}

export function createGenerationsService(deps: GenerationsServiceDeps): GenerationsService {
  const { prisma, storage, providerKey, queue, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const maxActive = deps.maxActivePerUser ?? 3;

  const enabledModelWhere = {
    status: 'ENABLED',
    provider: { gatewayName: providerKey },
    pricingVersion: { is: { active: true } },
  } satisfies Prisma.AiModelWhereInput;
  /** Free-form image-to-video models and the template (effects) model are different catalogues. */
  const freeFormModelWhere = {
    ...enabledModelWhere,
    capabilities: { is: { modes: { has: 'image-to-video' } } },
  } satisfies Prisma.AiModelWhereInput;
  const effectsModelWhere = {
    ...enabledModelWhere,
    capabilities: { is: { modes: { has: 'effects' } } },
  } satisfies Prisma.AiModelWhereInput;

  return {
    async listModels() {
      const models = await prisma.aiModel.findMany({
        where: freeFormModelWhere,
        include: { capabilities: true, pricingVersion: true },
        orderBy: { createdAt: 'asc' },
      });
      const views: ModelView[] = [];
      for (const model of models) {
        if (!model.capabilities || !model.pricingVersion) continue;
        const prices: Record<string, number> = {};
        for (const duration of model.capabilities.durations) {
          const quote = quoteForDuration(
            model.pricingVersion.pricingFormula,
            duration,
            model.pricingVersion.targetMarginBp,
          );
          prices[String(duration)] = Number(quote.credits);
        }
        views.push({
          modelId: model.modelId,
          name: model.displayNameRu,
          ...(model.descriptionRu ? { description: model.descriptionRu } : {}),
          durations: model.capabilities.durations,
          prices,
        });
      }
      return views;
    },

    async listTemplates() {
      const model = await prisma.aiModel.findFirst({
        where: effectsModelWhere,
        include: { capabilities: true, pricingVersion: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!model?.capabilities || !model.pricingVersion) return [];
      const prices: Record<string, number> = {};
      for (const duration of model.capabilities.durations) {
        prices[String(duration)] = Number(
          quoteForDuration(
            model.pricingVersion.pricingFormula,
            duration,
            model.pricingVersion.targetMarginBp,
          ).credits,
        );
      }
      const templates = await prisma.videoTemplate.findMany({
        where: { enabled: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return templates.map((t) => ({
        slug: t.slug,
        trending: t.trending,
        title: t.titleRu,
        ...(t.descriptionRu ? { description: t.descriptionRu } : {}),
        category: t.category,
        durations: model.capabilities!.durations,
        prices,
      }));
    },

    async uploadImage(userId, bytes) {
      const kind = detectImage(bytes);
      const assetId = randomUUID();
      const storageKey = `uploads/${userId}/${assetId}.${kind.extension}`;
      await prisma.asset.create({
        data: {
          id: assetId,
          userId,
          storageKey,
          mediaType: 'IMAGE',
          mimeType: kind.mimeType,
          status: 'PENDING_UPLOAD',
          retentionUntil: new Date(now().getTime() + UPLOAD_RETENTION_DAYS * DAY_MS),
        },
      });
      try {
        await storage.put(storageKey, bytes);
      } catch (err) {
        await prisma.asset.update({
          where: { id: assetId },
          data: { status: 'DELETED', deletedAt: now() },
        });
        throw err;
      }
      await prisma.asset.update({
        where: { id: assetId },
        data: {
          status: 'VALIDATED',
          sizeBytes: BigInt(bytes.byteLength),
          checksumSha256: createHash('sha256').update(bytes).digest('hex'),
        },
      });
      return { assetId };
    },

    async create(userId, input, correlationId) {
      const template = input.templateSlug
        ? await prisma.videoTemplate.findFirst({
            where: { slug: input.templateSlug, enabled: true },
            select: { slug: true, effectScene: true },
          })
        : null;
      if (input.templateSlug && !template) {
        throw new GenerationError('TEMPLATE_NOT_FOUND', 'template not found');
      }
      // A template decides the result itself: a free-form prompt is ignored.
      const prompt = template ? undefined : input.prompt?.trim() || undefined;
      if (prompt && prompt.length > MAX_PROMPT_LENGTH) {
        throw new GenerationError('PROMPT_TOO_LONG', 'prompt is too long');
      }

      const asset = await prisma.asset.findFirst({
        where: {
          id: input.assetId,
          userId,
          mediaType: 'IMAGE',
          status: 'VALIDATED',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!asset) throw new GenerationError('ASSET_NOT_FOUND', 'image not found');

      const model = await prisma.aiModel.findFirst({
        where: template
          ? effectsModelWhere
          : { ...freeFormModelWhere, ...(input.modelId ? { modelId: input.modelId } : {}) },
        include: { capabilities: true, pricingVersion: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!model?.capabilities || !model.pricingVersion) {
        throw new GenerationError('MODEL_NOT_FOUND', 'no model is available');
      }
      if (!model.capabilities.durations.includes(input.durationSeconds)) {
        throw new GenerationError('INVALID_DURATION', 'unsupported duration');
      }
      const price = quoteForDuration(
        model.pricingVersion.pricingFormula,
        input.durationSeconds,
        model.pricingVersion.targetMarginBp,
      );

      const started = now();
      const deadline = new Date(started.getTime() + GENERATION_DEADLINE_MS);
      const pricingVersionId = model.pricingVersion.id;

      let created: { row: GenerationRow; isNew: boolean };
      try {
        created = await prisma.$transaction(async (tx) => {
          // Everything below runs under the user's wallet lock: one generation request at a time per
          // user, so the idempotency check, the active-limit check and the hold cannot race.
          await lockUserAccount(tx, userId);

          const existing = await tx.generationRequest.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: input.requestId } },
            include: generationInclude,
          });
          if (existing) return { row: existing, isNew: false };

          const active = await tx.generationRequest.count({
            where: { userId, status: { in: ACTIVE_STATUSES } },
          });
          if (active >= maxActive) {
            throw new GenerationError('TOO_MANY_ACTIVE', 'too many unfinished generations');
          }

          const quote = await tx.generationQuote.create({
            data: {
              userId,
              modelId: model.id,
              pricingVersionId,
              settingsJson: {
                prompt: prompt ?? '',
                durationSeconds: input.durationSeconds,
                assetId: asset.id,
                ...(template
                  ? { templateSlug: template.slug, effectScene: template.effectScene }
                  : {}),
              },
              priceCredits: price.credits,
              providerCostEstimateMicros: price.providerCostUsdMicros,
              expiresAt: new Date(started.getTime() + QUOTE_TTL_MS),
              acceptedAt: started,
            },
            select: { id: true },
          });
          const generation = await tx.generationRequest.create({
            data: {
              userId,
              quoteId: quote.id,
              modelId: model.id,
              providerId: model.providerId,
              idempotencyKey: input.requestId,
              promptOriginal: prompt ?? null,
              promptFinal: prompt ?? null,
              status: 'AWAITING_CONFIRMATION',
              providerCostEstimateMicros: price.providerCostUsdMicros,
              deadlineAt: deadline,
            },
            select: { id: true },
          });
          await tx.generationInput.create({
            data: { generationId: generation.id, assetId: asset.id, inputRole: 'START_IMAGE' },
          });
          await postHold(tx, {
            userId,
            generationId: generation.id,
            amount: price.credits,
            expiresAt: new Date(deadline.getTime() + GENERATION_DEADLINE_MS),
          });
          const row = await tx.generationRequest.update({
            where: { id: generation.id },
            data: { status: 'RESERVED', reservedCredits: price.credits },
            include: generationInclude,
          });
          return { row, isNew: true };
        });
      } catch (err) {
        if (err instanceof WalletError && err.code === 'INSUFFICIENT_FUNDS') {
          throw new GenerationError('INSUFFICIENT_FUNDS', 'not enough credits');
        }
        throw err;
      }

      if (created.isNew) {
        try {
          await queue.enqueueSubmit(created.row.id, correlationId);
        } catch (err) {
          // Nothing will ever process this generation: give the credits back right away.
          logger?.error({ err, generationId: created.row.id }, 'could not enqueue generation');
          await failGeneration(prisma, created.row.id, {
            status: 'FAILED',
            errorCode: 'ENQUEUE_FAILED',
            message: 'could not enqueue the job',
          });
          throw new GenerationError('ENQUEUE_FAILED', 'the queue is unavailable');
        }
      }
      return toView(created.row);
    },

    async listReferences(userId) {
      const rows = await prisma.userReference.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map(toReferenceView);
    },

    async addReference(userId, assetId) {
      return prisma.$transaction(async (tx) => {
        // The user's wallet lock serializes the limit check against a parallel request.
        await lockUserAccount(tx, userId);
        const asset = await tx.asset.findFirst({
          where: { id: assetId, userId, mediaType: 'IMAGE', status: 'VALIDATED', deletedAt: null },
          select: { id: true },
        });
        if (!asset) throw new GenerationError('ASSET_NOT_FOUND', 'image not found');
        const existing = await tx.userReference.findUnique({ where: { assetId } });
        if (existing) return toReferenceView(existing);
        const count = await tx.userReference.count({ where: { userId } });
        if (count >= MAX_REFERENCES) {
          throw new GenerationError('REFERENCE_LIMIT', 'too many saved photos');
        }
        // A saved photo is kept until the user removes it: no retention date.
        await tx.asset.update({ where: { id: assetId }, data: { retentionUntil: null } });
        return toReferenceView(await tx.userReference.create({ data: { userId, assetId } }));
      });
    },

    async removeReference(userId, referenceId) {
      await prisma
        .$transaction(async (tx) => {
          const ref = await tx.userReference.findFirst({
            where: { id: referenceId, userId },
            include: { asset: { include: { _count: { select: { generationInputs: true } } } } },
          });
          if (!ref) throw new GenerationError('REFERENCE_NOT_FOUND', 'reference not found');
          await tx.userReference.delete({ where: { id: ref.id } });
          // Used as the input of a video: that rule (30 days) applies again. Otherwise it goes now.
          if (ref.asset._count.generationInputs > 0) {
            await tx.asset.update({
              where: { id: ref.assetId },
              data: { retentionUntil: new Date(now().getTime() + UPLOAD_RETENTION_DAYS * DAY_MS) },
            });
          } else {
            await tx.asset.update({
              where: { id: ref.assetId },
              data: { status: 'DELETED', deletedAt: now() },
            });
          }
          return {
            assetId: ref.assetId,
            key: ref.asset.storageKey,
            unused: ref.asset._count.generationInputs === 0,
          };
        })
        .then(async (done) => {
          if (done.unused) {
            try {
              await storage.delete(done.key);
            } catch (err) {
              logger?.warn(
                { err, assetId: done.assetId },
                'could not delete a removed reference file',
              );
            }
          }
        });
    },

    async getReferenceImage(userId, referenceId) {
      const ref = await prisma.userReference.findFirst({
        where: { id: referenceId, userId, asset: { deletedAt: null } },
        include: { asset: { select: { storageKey: true, mimeType: true } } },
      });
      if (!ref) throw new GenerationError('REFERENCE_NOT_FOUND', 'reference not found');
      return { bytes: await storage.get(ref.asset.storageKey), mimeType: ref.asset.mimeType };
    },

    async get(userId, generationId) {
      const row = await prisma.generationRequest.findFirst({
        where: { id: generationId, userId },
        include: generationInclude,
      });
      if (!row) throw new GenerationError('GENERATION_NOT_FOUND', 'generation not found');
      return toView(row);
    },

    async list(userId, limit = 20) {
      const rows = await prisma.generationRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 50),
        include: generationInclude,
      });
      return rows.map(toView);
    },
  };
}
