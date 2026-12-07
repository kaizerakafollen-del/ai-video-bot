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

/**
 * Top-up packs: 1 Star = 1 credit plus a volume bonus. A video costs 215 credits, so the old
 * 100-Star pack bought nothing; the old codes are switched off below (their orders stay as they are).
 */
const PACKAGES = [
  { code: 'p250', name: 'Старт', xtrAmount: 250n, creditsAmount: 250n },
  { code: 'p500', name: 'Базовый', xtrAmount: 500n, creditsAmount: 500n, bonusCredits: 25n },
  { code: 'p1000', name: 'Профи', xtrAmount: 1000n, creditsAmount: 1000n, bonusCredits: 100n },
  { code: 'p2500', name: 'Макс', xtrAmount: 2500n, creditsAmount: 2500n, bonusCredits: 375n },
];
const LEGACY_PACKAGE_CODES = ['starter', 'basic', 'pro'];

async function main() {
  for (const p of PACKAGES) {
    await prisma.topupPackage.upsert({
      where: { code_version: { code: p.code, version: 1 } },
      update: {},
      create: { ...p, version: 1 },
    });
  }
  await prisma.topupPackage.updateMany({
    where: { code: { in: LEGACY_PACKAGE_CODES }, enabled: true },
    data: { enabled: false },
  });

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

  // ── Effects: ready-made templates (Kling Effects). The user only picks a template and a photo. ──
  // Price set by the owner: about 390 RUB for 5 s = 215 credits (1 credit = 1 Star, about 1.82 RUB
  // when a user buys Stars), 430 for 10 s. The provider cost is recorded next to it for reporting.
  const mockEffects = await prisma.aiModel.upsert({
    where: { modelId: 'mock-effects-v1' },
    update: {},
    create: {
      providerId: mockProvider.id,
      vendor: 'mock',
      modelId: 'mock-effects-v1',
      displayNameRu: 'Шаблоны (mock)',
      descriptionRu: 'Тестовые шаблоны без обращения к платным провайдерам.',
      endpoint: 'mock/effects',
      status: 'ENABLED',
    },
  });
  await prisma.modelCapability.upsert({
    where: { modelId: mockEffects.id },
    update: {},
    create: {
      modelId: mockEffects.id,
      modes: ['effects'],
      durations: [5, 10],
      resolutions: [],
      aspectRatios: [],
      audioSupported: false,
      maxReferenceCount: 0,
      inputSchema: { effect_scene: { type: 'string', required: true }, image: { type: 'string' } },
    },
  });
  const mockEffectsPricing = await prisma.modelPricingVersion.upsert({
    where: { modelId_version: { modelId: mockEffects.id, version: 1 } },
    // A mock price may be corrected in place (no real money, history does not matter).
    update: {
      pricingFormula: { kind: 'fixed_credits', by_duration_credits: { '5': 215, '10': 430 } },
    },
    create: {
      modelId: mockEffects.id,
      version: 1,
      validFrom: new Date('2026-12-06T00:00:00Z'),
      active: true,
      targetMarginBp: 0,
      pricingFormula: { kind: 'fixed_credits', by_duration_credits: { '5': 215, '10': 430 } },
      providerPriceSnapshot: { source: 'mock', note: 'same prices as the real effects model' },
    },
  });
  await prisma.aiModel.update({
    where: { id: mockEffects.id },
    data: { pricingVersionId: mockEffectsPricing.id },
  });

  // The real model stays DRAFT with an inactive price until the owner approves paid calls.
  const klingEffects = await prisma.aiModel.upsert({
    where: { modelId: 'kling-effects-v1.6-pro' },
    update: {},
    create: {
      providerId: fal.id,
      vendor: 'kling',
      modelId: 'kling-effects-v1.6-pro',
      displayNameRu: 'Kling Effects',
      descriptionRu: 'Готовые эффекты Kling по одному фото: 5 или 10 секунд.',
      endpoint: 'fal-ai/kling-video/v1.6/pro/effects',
      status: 'DRAFT',
    },
  });
  await prisma.modelCapability.upsert({
    where: { modelId: klingEffects.id },
    update: {},
    create: {
      modelId: klingEffects.id,
      modes: ['effects'],
      durations: [5, 10],
      resolutions: [],
      aspectRatios: [],
      audioSupported: false,
      maxReferenceCount: 0,
      inputSchema: {
        effect_scene: { type: 'string', required: true },
        input_image_urls: { type: 'string[]', required: true, note: 'exactly one image' },
        duration: { type: 'enum', values: ['5', '10'], default: '5' },
        enable_safety_checker: { type: 'boolean', default: true },
      },
    },
  });
  const klingEffectsPricing = {
    kind: 'fixed_credits',
    by_duration_credits: { '5': 215, '10': 430 },
    // Provider cost (fal, $0.098 per second): recorded for reporting, not used for the price.
    by_duration_usd_micros: { '5': 490000, '10': 980000 },
  };
  await prisma.modelPricingVersion.upsert({
    where: { modelId_version: { modelId: klingEffects.id, version: 1 } },
    // Still inactive and never used for a real generation: safe to correct in place.
    update: { pricingFormula: klingEffectsPricing, targetMarginBp: 0 },
    create: {
      modelId: klingEffects.id,
      version: 1,
      validFrom: new Date('2026-12-06T00:00:00Z'),
      active: false,
      targetMarginBp: 0,
      pricingFormula: klingEffectsPricing,
      providerPriceSnapshot: {
        source_url: 'https://fal.ai/models/fal-ai/kling-video/v1.6/pro/effects/llms.txt',
        checked_at: '2026-11-26',
        price: '$0.098 per second',
        note: 're-check the price and the effect list before enabling',
      },
    },
  });

  // Slug = effect_scene of the provider. Titles describe the effect by its name: previews and
  // exact wording get refined after the first real test runs.
  const TRENDING = new Set(['bouncy_dance', 'running_man', 'dollar_rain_pro', 'vampire_transform']);
  const TEMPLATES: { slug: string; title: string; description: string; category: string }[] = [
    {
      slug: 'bouncy_dance',
      title: 'Пружинистый танец',
      description: 'Весело пританцовывает в такт.',
      category: 'dance',
    },
    {
      slug: 'drunk_dance',
      title: 'Танец навеселе',
      description: 'Заплетающийся, но очень уверенный танец.',
      category: 'dance',
    },
    {
      slug: 'poping',
      title: 'Поппинг',
      description: 'Резкие уличные движения.',
      category: 'dance',
    },
    {
      slug: 'smooth_sailing_dance',
      title: 'Плавный танец',
      description: 'Мягкие скользящие движения.',
      category: 'dance',
    },
    {
      slug: 'ghost_step_dance',
      title: 'Призрачный шаг',
      description: 'Скользит, как по льду.',
      category: 'dance',
    },
    {
      slug: 'motorcycle_dance',
      title: 'Танец с мотоциклом',
      description: 'Движения в стиле байкера.',
      category: 'dance',
    },
    {
      slug: 'expression_challenge',
      title: 'Испытание эмоциями',
      description: 'Быстрая смена выражений лица.',
      category: 'meme',
    },
    {
      slug: 'thumbs_up_pro',
      title: 'Большой палец',
      description: 'Одобрительный жест в камеру.',
      category: 'meme',
    },
    {
      slug: 'dollar_rain_pro',
      title: 'Дождь из долларов',
      description: 'Деньги сыплются с неба.',
      category: 'meme',
    },
    {
      slug: 'happy_birthday',
      title: 'С днём рождения',
      description: 'Праздничное поздравление.',
      category: 'meme',
    },
    {
      slug: 'vampire_transform',
      title: 'Превращение в вампира',
      description: 'Плавное превращение в вампира.',
      category: 'transform',
    },
    {
      slug: 'zombie_transform',
      title: 'Превращение в зомби',
      description: 'Плавное превращение в зомби.',
      category: 'transform',
    },
    {
      slug: 'demon_transform',
      title: 'Превращение в демона',
      description: 'Плавное превращение в демона.',
      category: 'transform',
    },
    {
      slug: 'witch_transform',
      title: 'Превращение в ведьму',
      description: 'Плавное превращение в ведьму.',
      category: 'transform',
    },
    {
      slug: 'bullet_time_360',
      title: 'Пуля-время 360°',
      description: 'Камера облетает героя по кругу.',
      category: 'adventure',
    },
    {
      slug: 'running_man',
      title: 'Бегущий человек',
      description: 'Динамичный бег.',
      category: 'adventure',
    },
    {
      slug: 'martial_arts',
      title: 'Боевые искусства',
      description: 'Эффектные приёмы.',
      category: 'adventure',
    },
    {
      slug: 'snowboarding',
      title: 'Сноуборд',
      description: 'Спуск на сноуборде.',
      category: 'adventure',
    },
    {
      slug: 'pure_white_wings',
      title: 'Белые крылья',
      description: 'За спиной раскрываются белые крылья.',
      category: 'adventure',
    },
    {
      slug: 'black_wings',
      title: 'Чёрные крылья',
      description: 'За спиной раскрываются чёрные крылья.',
      category: 'adventure',
    },
  ];
  for (const [index, t] of TEMPLATES.entries()) {
    await prisma.videoTemplate.upsert({
      where: { slug: t.slug },
      update: { trending: TRENDING.has(t.slug) },
      create: {
        slug: t.slug,
        trending: TRENDING.has(t.slug),
        titleRu: t.title,
        descriptionRu: t.description,
        category: t.category,
        effectScene: t.slug,
        sortOrder: (index + 1) * 10,
      },
    });
  }

  const counts = {
    topupPackages: await prisma.topupPackage.count(),
    providers: await prisma.provider.count(),
    aiModels: await prisma.aiModel.count(),
    videoTemplates: await prisma.videoTemplate.count(),
    systemAccounts: await prisma.walletAccount.count({ where: { kind: 'SYSTEM' } }),
  };
  process.stdout.write(`seed ok: ${JSON.stringify(counts)}\n`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
