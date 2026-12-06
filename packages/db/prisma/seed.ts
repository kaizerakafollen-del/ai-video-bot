/**
 * Dev seed: idempotent reference data only (no users, no balances, no secrets).
 * Run: pnpm --filter @avp/db run seed
 *
 * Models are created as DRAFT — enabling a model requires an active pricing version and an
 * explicit admin action (Phase 5+). Prices come from docs/PROVIDERS_RESEARCH.md (checked 2026-12-02).
 */
import { createPrismaClient } from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not set');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 2 });

const PACKAGES = [
  { code: 'starter', name: 'Starter', xtrAmount: 100n, creditsAmount: 100n },
  { code: 'basic', name: 'Basic', xtrAmount: 250n, creditsAmount: 250n },
  { code: 'pro', name: 'Pro', xtrAmount: 1000n, creditsAmount: 1000n },
];

async function main() {
  for (const p of PACKAGES) {
    await prisma.topupPackage.upsert({
      where: { code_version: { code: p.code, version: 1 } },
      update: {},
      create: { ...p, version: 1 },
    });
  }

  await prisma.provider.upsert({
    where: { vendorName_gatewayName: { vendorName: 'mock', gatewayName: 'mock' } },
    update: {},
    create: { vendorName: 'mock', gatewayName: 'mock' },
  });

  const fal = await prisma.provider.upsert({
    where: { vendorName_gatewayName: { vendorName: 'kling', gatewayName: 'fal' } },
    update: {},
    create: { vendorName: 'kling', gatewayName: 'fal' },
  });

  await prisma.providerCredential.upsert({
    where: { providerId_name: { providerId: fal.id, name: 'api_key' } },
    update: {},
    // Reference to an env var — the key itself is never stored in the DB.
    create: { providerId: fal.id, name: 'api_key', secretRef: 'env:FAL_KEY' },
  });

  const kling25 = await prisma.aiModel.upsert({
    where: { modelId: 'kling-2.5-turbo-pro-i2v' },
    update: {},
    create: {
      providerId: fal.id,
      vendor: 'kling',
      modelId: 'kling-2.5-turbo-pro-i2v',
      displayNameRu: 'Kling 2.5 Turbo Pro',
      descriptionRu: 'Оживление изображения: 5 или 10 секунд, без звука.',
      endpoint: 'fal-ai/kling-video/v2.5-turbo/pro/image-to-video',
      status: 'DRAFT',
    },
  });

  await prisma.modelCapability.upsert({
    where: { modelId: kling25.id },
    update: {},
    create: {
      modelId: kling25.id,
      modes: ['image-to-video'],
      durations: [5, 10],
      resolutions: [],
      aspectRatios: [],
      audioSupported: false,
      maxReferenceCount: 0,
      inputSchema: {
        prompt: { type: 'string', required: true, maxLength: 2500 },
        image_url: { type: 'string', required: true },
        duration: { type: 'enum', values: ['5', '10'], default: '5' },
        negative_prompt: { type: 'string', default: 'blur, distort, and low quality' },
        cfg_scale: { type: 'number', min: 0, max: 1, default: 0.5 },
        tail_image_url: { type: 'string' },
      },
    },
  });

  await prisma.modelPricingVersion.upsert({
    where: { modelId_version: { modelId: kling25.id, version: 1 } },
    update: {},
    create: {
      modelId: kling25.id,
      version: 1,
      validFrom: new Date('2026-12-02T00:00:00Z'),
      active: false,
      targetMarginBp: 4000,
      pricingFormula: {
        kind: 'fixed_table',
        by_duration_usd_micros: { '5': 350000, '10': 700000 },
        overhead_usd_micros: 25000,
        failure_reserve_bp: 500,
        star_usd_micros: 13000,
        credits_per_xtr: 1,
        min_price_credits: 10,
        rounding_step_credits: 1,
      },
      providerPriceSnapshot: {
        source_url:
          'https://fal.ai/models/fal-ai/kling-video/v2.5-turbo/pro/image-to-video/llms.txt',
        checked_at: '2026-12-02',
        price: '$0.35 per 5s, +$0.07 per extra second',
      },
    },
  });

  // Mock model: the whole generation chain works without paid provider calls. The API serves
  // models of the provider that matches PROVIDER_MODE, so this one is invisible with PROVIDER_MODE=fal.
  const mockProvider = await prisma.provider.findUniqueOrThrow({
    where: { vendorName_gatewayName: { vendorName: 'mock', gatewayName: 'mock' } },
  });
  const mockModel = await prisma.aiModel.upsert({
    where: { modelId: 'mock-i2v-v1' },
    update: {},
    create: {
      providerId: mockProvider.id,
      vendor: 'mock',
      modelId: 'mock-i2v-v1',
      displayNameRu: 'Тестовая модель (mock)',
      descriptionRu: 'Не обращается к платным провайдерам: возвращает короткое тестовое видео.',
      endpoint: 'mock/image-to-video',
      status: 'ENABLED',
    },
  });
  await prisma.modelCapability.upsert({
    where: { modelId: mockModel.id },
    update: {},
    create: {
      modelId: mockModel.id,
      modes: ['image-to-video'],
      durations: [5, 10],
      resolutions: [],
      aspectRatios: [],
      audioSupported: false,
      maxReferenceCount: 0,
      inputSchema: {
        prompt: { type: 'string', required: false, maxLength: 2500 },
        image_url: { type: 'string', required: true },
        duration: { type: 'enum', values: ['5', '10'], default: '5' },
      },
    },
  });
  const mockPricing = await prisma.modelPricingVersion.upsert({
    where: { modelId_version: { modelId: mockModel.id, version: 1 } },
    update: {},
    create: {
      modelId: mockModel.id,
      version: 1,
      validFrom: new Date('2026-12-02T00:00:00Z'),
      active: true,
      targetMarginBp: 0,
      // Price set by the owner: 100 credits per 5 seconds (1 credit = 1 Star).
      pricingFormula: { kind: 'fixed_credits', by_duration_credits: { '5': 100, '10': 200 } },
      providerPriceSnapshot: { source: 'mock', note: 'no provider cost' },
    },
  });
  await prisma.aiModel.update({
    where: { id: mockModel.id },
    data: { pricingVersionId: mockPricing.id },
  });

  const counts = {
    topupPackages: await prisma.topupPackage.count(),
    providers: await prisma.provider.count(),
    aiModels: await prisma.aiModel.count(),
    systemAccounts: await prisma.walletAccount.count({ where: { kind: 'SYSTEM' } }),
  };
  process.stdout.write(`seed ok: ${JSON.stringify(counts)}\n`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
