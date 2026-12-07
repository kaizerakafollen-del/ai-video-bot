import {
  addReferenceRequestSchema,
  createGenerationRequestSchema,
  generationIdParamsSchema,
  referenceIdParamsSchema,
  type GenerationView,
  type ModelView,
  type ReferenceView,
  type TemplateView,
  type UploadResponse,
} from '@avp/contracts';
import {
  GenerationError,
  MAX_IMAGE_BYTES,
  type GenerationErrorCode,
  type GenerationsService,
} from '@avp/generations';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { createActiveUserGuard } from '../auth/active-user.js';
import type { AuthStore } from '../auth/index.js';

export interface GenerationsPluginOptions {
  /** TELEGRAM_BOT_TOKEN. Without it every route answers 503. */
  botToken: string | undefined;
  initDataMaxAgeSeconds?: number | undefined;
  authStore: AuthStore;
  generations: GenerationsService;
}

const STATUS_BY_CODE: Record<GenerationErrorCode, number> = {
  INVALID_IMAGE: 400,
  IMAGE_TOO_LARGE: 413,
  ASSET_NOT_FOUND: 404,
  MODEL_NOT_FOUND: 404,
  TEMPLATE_NOT_FOUND: 404,
  INVALID_DURATION: 400,
  PROMPT_TOO_LONG: 400,
  INSUFFICIENT_FUNDS: 402,
  TOO_MANY_ACTIVE: 429,
  GENERATION_NOT_FOUND: 404,
  ENQUEUE_FAILED: 503,
  REFERENCE_NOT_FOUND: 404,
  REFERENCE_LIMIT: 409,
};

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Mini App routes for video generation: models, photo upload, create, status, history. */
export const generationsPlugin: FastifyPluginAsync<GenerationsPluginOptions> = async (
  app,
  opts,
) => {
  const activeUser = createActiveUserGuard(opts);

  // Photos arrive as the raw request body. The real type is detected from the bytes, so the
  // Content-Type header only has to be one of these to get past the parser.
  app.addContentTypeParser(
    IMAGE_TYPES,
    { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES + 1024 },
    (_req, body, done) => done(null, body),
  );

  function fail(reply: FastifyReply, requestId: string, err: unknown) {
    if (err instanceof GenerationError) {
      return reply
        .code(STATUS_BY_CODE[err.code])
        .send({ error: err.code.toLowerCase(), requestId });
    }
    throw err;
  }

  app.get('/models', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const body: ModelView[] = await opts.generations.listModels();
    return body;
  });

  app.get('/templates', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const body: TemplateView[] = await opts.generations.listTemplates();
    return body;
  });

  app.post('/uploads', { bodyLimit: MAX_IMAGE_BYTES + 1024 }, async (req, reply) => {
    const user = await activeUser(req, reply, { requireConsent: true });
    if (!user) return reply;
    if (!Buffer.isBuffer(req.body)) {
      return reply.code(415).send({ error: 'unsupported_media_type', requestId: req.id });
    }
    try {
      const { assetId } = await opts.generations.uploadImage(user.userId, new Uint8Array(req.body));
      const body: UploadResponse = { assetId };
      return reply.code(201).send(body);
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });

  app.post('/generations', async (req, reply) => {
    const user = await activeUser(req, reply, { requireConsent: true });
    if (!user) return reply;
    const parsed = createGenerationRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', requestId: req.id });
    }
    try {
      const body: GenerationView = await opts.generations.create(user.userId, parsed.data, req.id);
      return reply.code(202).send(body);
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });

  app.get('/generations', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const body: GenerationView[] = await opts.generations.list(user.userId);
    return body;
  });

  app.get('/generations/:id', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const params = generationIdParamsSchema.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found', requestId: req.id });
    try {
      const body: GenerationView = await opts.generations.get(user.userId, params.data.id);
      return body;
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });

  app.get('/references', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const body: ReferenceView[] = await opts.generations.listReferences(user.userId);
    return body;
  });

  app.post('/references', async (req, reply) => {
    const user = await activeUser(req, reply, { requireConsent: true });
    if (!user) return reply;
    const parsed = addReferenceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', requestId: req.id });
    }
    try {
      const body: ReferenceView = await opts.generations.addReference(
        user.userId,
        parsed.data.assetId,
      );
      return reply.code(201).send(body);
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });

  app.delete('/references/:id', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const params = referenceIdParamsSchema.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found', requestId: req.id });
    try {
      await opts.generations.removeReference(user.userId, params.data.id);
      return reply.code(204).send();
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });

  app.get('/references/:id/image', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const params = referenceIdParamsSchema.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found', requestId: req.id });
    try {
      const image = await opts.generations.getReferenceImage(user.userId, params.data.id);
      return reply
        .header('content-type', image.mimeType)
        .header('cache-control', 'private, max-age=300')
        .send(Buffer.from(image.bytes));
    } catch (err) {
      return fail(reply, req.id, err);
    }
  });
};
