<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  ApiError,
  createApiClient,
  type ApiClient,
  type Generation,
  type Reference,
  type Session,
  type Template,
  type TopupPackage,
  type VideoModel,
  type Wallet,
} from './api';
import TabBar from './TabBar.vue';
import type { Tab } from './tabs';
import TemplateTile from './TemplateTile.vue';
import { getWebApp } from './telegram';

type View = 'loading' | 'outside' | 'blocked' | 'error' | 'consent' | 'ready';

const MAX_REFERENCES = 3;

const view = ref<View>('loading');
const session = ref<Session>();
const agreed = ref(false);
const submitting = ref(false);
const consentError = ref(false);
const wallet = ref<Wallet>();
const packages = ref<TopupPackage[]>([]);
const buying = ref<string>();
const walletError = ref(false);
const paymentNote = ref<'pending' | 'cancelled' | 'failed'>();
const model = ref<VideoModel>();
const templates = ref<Template[]>([]);
const references = ref<Reference[]>([]);
/** Object URLs of the saved photos (they load with the auth header, so a plain <img src> is not enough). */
const referenceUrls = reactive<Record<string, string>>({});
const referenceError = ref<string>();
const referenceBusy = ref(false);

const tab = ref<Tab>('home');
/** Undefined = no template open; 'custom' = free-form description; otherwise a catalogue template. */
const selected = ref<'custom' | Template>();
const showTopup = ref(false);
const showResult = ref(false);
const category = ref('all');
const selectedPack = ref<string>();
const offerAccepted = ref(false);

const photoFile = ref<File>();
const photoUrl = ref<string>();
const photoReference = ref<Reference>();
const uploadInput = ref<HTMLInputElement>();
const referenceInput = ref<HTMLInputElement>();
const prompt = ref('');
const duration = ref(5);
const creating = ref(false);
const createError = ref<string>();
const current = ref<Generation>();
const history = ref<Generation[]>([]);
let client: ApiClient | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;
let webApp: ReturnType<typeof getWebApp>;

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Все',
  dance: 'Танцы',
  meme: 'Мемы',
  transform: 'Превращения',
  adventure: 'Приключения',
};
const CATEGORY_ORDER = ['dance', 'meme', 'transform', 'adventure'];

const categories = computed(() => {
  const present = new Set(templates.value.map((t) => t.category));
  const known = CATEGORY_ORDER.filter((c) => present.has(c));
  const other = [...present].filter((c) => !CATEGORY_ORDER.includes(c));
  return [...known, ...other];
});
const trending = computed(() => templates.value.filter((t) => t.trending));
const byCategory = (c: string) => templates.value.filter((t) => t.category === c);
const visible = computed(() =>
  category.value === 'all' ? templates.value : byCategory(category.value),
);
const label = (c: string) => CATEGORY_LABELS[c] ?? c;

const chosen = computed(() => (typeof selected.value === 'object' ? selected.value : undefined));
const options = computed(() => chosen.value ?? model.value);
const price = computed(() => options.value?.prices[String(duration.value)]);
const hasPhoto = computed(() => Boolean(photoFile.value ?? photoReference.value));
const busy = computed(() => creating.value || current.value?.status === 'PROCESSING');
const activeTab = computed<Tab>(() => {
  if (selected.value || showResult.value) return 'create';
  if (showTopup.value) return 'profile';
  return tab.value;
});

/** The cheapest video, to tell how many videos a pack buys. */
const cheapestVideo = computed(() => {
  const all = templates.value.flatMap((t) => Object.values(t.prices));
  if (model.value) all.push(...Object.values(model.value.prices));
  return all.length ? Math.min(...all) : undefined;
});
const videosFor = (credits: number) =>
  cheapestVideo.value ? Math.floor(credits / cheapestVideo.value) : undefined;
const bonusPercent = (p: TopupPackage) =>
  p.bonusCredits > 0 ? Math.round((p.bonusCredits / (p.credits - p.bonusCredits)) * 100) : 0;
const bestPack = computed(() =>
  packages.value.reduce<TopupPackage | undefined>(
    (best, p) => (!best || bonusPercent(p) > bonusPercent(best) ? p : best),
    undefined,
  ),
);
const packToBuy = computed(() => packages.value.find((p) => p.code === selectedPack.value));

function templateTitle(g: Generation): string {
  return templates.value.find((t) => t.slug === g.templateSlug)?.title ?? 'Своё видео';
}
const dateLabel = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
const STATUS_LABELS: Record<Generation['status'], string> = {
  DONE: 'Готово',
  PROCESSING: 'В работе',
  FAILED: 'Ошибка, кредиты возвращены',
};

async function loadWallet() {
  if (!client) return;
  walletError.value = false;
  try {
    const [w, p] = await Promise.all([client.getWallet(), client.getPackages()]);
    wallet.value = w;
    packages.value = p;
    if (!selectedPack.value || !p.some((x) => x.code === selectedPack.value)) {
      selectedPack.value = (p.find((x) => x.code === 'p500') ?? p[0])?.code;
    }
  } catch {
    walletError.value = true;
  }
}

async function loadReferences() {
  const api = client;
  if (!api) return;
  try {
    references.value = await api.listReferences();
  } catch {
    return;
  }
  const keep = new Set(references.value.map((r) => r.id));
  for (const id of Object.keys(referenceUrls)) {
    if (!keep.has(id)) {
      URL.revokeObjectURL(referenceUrls[id] ?? '');
      delete referenceUrls[id];
    }
  }
  await Promise.all(
    references.value
      .filter((r) => !referenceUrls[r.id])
      .map(async (r) => {
        try {
          referenceUrls[r.id] = URL.createObjectURL(await api.getReferenceImage(r.id));
        } catch {
          // The slot stays empty; the next reload tries again.
        }
      }),
  );
}

const CREATE_ERRORS: Record<string, string> = {
  insufficient_funds: 'Недостаточно кредитов. Пополните баланс.',
  too_many_active: 'Уже идёт создание видео. Дождитесь результата.',
  invalid_image: 'Не удалось прочитать фото. Подойдут JPEG, PNG или WebP.',
  image_too_large: 'Фото слишком большое.',
  asset_not_found: 'Фото не найдено. Выберите его заново.',
  invalid_duration: 'Эта длительность недоступна.',
  prompt_too_long: 'Описание слишком длинное.',
  network: 'Нет связи с сервером. Попробуйте ещё раз.',
};

function createErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    return CREATE_ERRORS[err.code] ?? 'Не удалось создать видео. Попробуйте позже.';
  }
  return 'Не удалось создать видео. Попробуйте позже.';
}

async function loadGenerations() {
  if (!client) return;
  try {
    const [m, list, tpl] = await Promise.all([
      client.getModels(),
      client.listGenerations(),
      client.getTemplates().catch(() => [] as Template[]),
    ]);
    model.value = m[0];
    templates.value = tpl;
    if (m[0] && !m[0].durations.includes(duration.value)) duration.value = m[0].durations[0] ?? 5;
    history.value = list;
    const active = list.find((g) => g.status === 'PROCESSING');
    if (active && !current.value) {
      current.value = active;
      showResult.value = true;
      schedulePoll(active.id);
    }
  } catch {
    // The wallet block shows its own error; without a model and templates the home stays empty.
  }
}

function schedulePoll(id: string) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => void poll(id), 3000);
}

async function poll(id: string) {
  if (!client || stopped) return;
  try {
    const g = await client.getGeneration(id);
    current.value = g;
    if (g.status === 'PROCESSING') {
      schedulePoll(id);
      return;
    }
    await Promise.all([loadWallet(), loadGenerations()]);
  } catch {
    schedulePoll(id);
  }
}

function clearPhoto() {
  if (photoUrl.value) URL.revokeObjectURL(photoUrl.value);
  photoUrl.value = undefined;
  photoFile.value = undefined;
  photoReference.value = undefined;
  if (uploadInput.value) uploadInput.value.value = '';
}

function go(next: Tab) {
  tab.value = next;
  selected.value = undefined;
  showTopup.value = false;
  showResult.value = false;
}

function openCategory(c: string) {
  category.value = c;
  go('create');
}

function choose(next: 'custom' | Template) {
  clearPhoto();
  selected.value = next;
  createError.value = undefined;
  const durations = (typeof next === 'object' ? next : model.value)?.durations ?? [5];
  if (!durations.includes(duration.value)) duration.value = durations[0] ?? 5;
}

function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  clearPhoto();
  photoFile.value = file;
  photoUrl.value = URL.createObjectURL(file);
}

function chooseReference(r: Reference) {
  if (busy.value) return;
  if (photoUrl.value) URL.revokeObjectURL(photoUrl.value);
  photoUrl.value = undefined;
  photoFile.value = undefined;
  photoReference.value = r;
}

const REFERENCE_ERRORS: Record<string, string> = {
  reference_limit: `Можно сохранить до ${MAX_REFERENCES} фото. Удалите одно из них.`,
  invalid_image: 'Не удалось прочитать фото. Подойдут JPEG, PNG или WebP.',
  image_too_large: 'Фото слишком большое.',
  network: 'Нет связи с сервером. Попробуйте ещё раз.',
};

async function saveReference(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!client || !file || referenceBusy.value) return;
  referenceBusy.value = true;
  referenceError.value = undefined;
  try {
    await client.addReference(await client.uploadImage(file));
    await loadReferences();
  } catch (err) {
    referenceError.value =
      (err instanceof ApiError ? REFERENCE_ERRORS[err.code] : undefined) ??
      'Не удалось сохранить фото. Попробуйте позже.';
  } finally {
    referenceBusy.value = false;
  }
}

async function removeReference(r: Reference) {
  if (!client || referenceBusy.value) return;
  referenceBusy.value = true;
  referenceError.value = undefined;
  try {
    await client.removeReference(r.id);
    if (photoReference.value?.id === r.id) photoReference.value = undefined;
    await loadReferences();
  } catch {
    referenceError.value = 'Не удалось удалить фото. Попробуйте позже.';
  } finally {
    referenceBusy.value = false;
  }
}

async function createVideo() {
  const saved = photoReference.value;
  const file = photoFile.value;
  if (!client || (!saved && !file) || busy.value) return;
  creating.value = true;
  createError.value = undefined;
  current.value = undefined;
  try {
    const assetId = saved ? saved.assetId : await client.uploadImage(file as File);
    const g = await client.createGeneration({
      assetId,
      ...(!chosen.value && prompt.value.trim() ? { prompt: prompt.value.trim() } : {}),
      durationSeconds: duration.value,
      ...(chosen.value ? { templateSlug: chosen.value.slug } : {}),
      requestId: crypto.randomUUID(),
    });
    current.value = g;
    showResult.value = true;
    clearPhoto();
    prompt.value = '';
    await loadWallet();
    schedulePoll(g.id);
  } catch (err) {
    createError.value = createErrorText(err);
  } finally {
    creating.value = false;
  }
}

function again() {
  current.value = undefined;
  go('home');
}

async function show(s: Session) {
  session.value = s;
  view.value = s.consent.required ? 'consent' : 'ready';
  if (view.value === 'ready') await loadAll();
}

async function loadAll() {
  await Promise.all([loadWallet(), loadGenerations(), loadReferences()]);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The webhook may lag behind the payment: poll the balance briefly until it changes. */
async function waitForCredit(before: string | undefined) {
  paymentNote.value = 'pending';
  for (let i = 0; i < 8; i++) {
    await sleep(1500);
    await loadWallet();
    if (wallet.value && wallet.value.available !== before) {
      paymentNote.value = undefined;
      return;
    }
  }
}

async function buy() {
  const pack = packToBuy.value;
  if (!client || !webApp || !pack || buying.value || !offerAccepted.value) return;
  buying.value = pack.code;
  paymentNote.value = undefined;
  try {
    const url = await client.createInvoice(pack.code);
    const before = wallet.value?.available;
    webApp.openInvoice(url, (status) => {
      buying.value = undefined;
      if (status === 'paid') void waitForCredit(before);
      else if (status === 'failed') paymentNote.value = 'failed';
      else if (status === 'cancelled') paymentNote.value = 'cancelled';
    });
  } catch {
    buying.value = undefined;
    paymentNote.value = 'failed';
  }
}

async function start() {
  webApp = getWebApp();
  if (!webApp) {
    view.value = 'outside';
    return;
  }
  webApp.ready();
  webApp.expand();
  client = createApiClient(webApp.initData);
  view.value = 'loading';
  try {
    await show(await client.bootstrapSession());
  } catch (err) {
    view.value = err instanceof ApiError && err.code === 'user_blocked' ? 'blocked' : 'error';
  }
}

async function accept() {
  if (!client || !session.value || !agreed.value || submitting.value) return;
  submitting.value = true;
  consentError.value = false;
  try {
    await client.acceptConsent(session.value.consent);
    view.value = 'ready';
    await loadAll();
  } catch {
    consentError.value = true;
  } finally {
    submitting.value = false;
  }
}

onMounted(start);
onBeforeUnmount(() => {
  stopped = true;
  clearTimeout(pollTimer);
  clearPhoto();
  for (const url of Object.values(referenceUrls)) URL.revokeObjectURL(url);
});
</script>

<template>
  <main class="shell" :class="{ padded: view === 'ready' }">
    <template v-if="view !== 'ready'">
      <h1 class="brand">AI Video</h1>

      <p v-if="view === 'loading'">Загрузка…</p>

      <p v-else-if="view === 'outside'">
        Откройте это приложение из Telegram: отправьте боту /start.
      </p>

      <p v-else-if="view === 'blocked'">
        Доступ к сервису ограничен. Если это ошибка, напишите в поддержку.
      </p>

      <template v-else-if="view === 'error'">
        <p>Не удалось подключиться к серверу.</p>
        <button type="button" class="cta" @click="start">Повторить</button>
      </template>

      <form v-else-if="view === 'consent' && session" @submit.prevent="accept">
        <p>Чтобы продолжить, примите условия использования и политику конфиденциальности.</p>
        <p class="muted">
          Версии документов: условия {{ session.consent.termsVersion }}, политика
          {{ session.consent.privacyVersion }}.
        </p>
        <label class="check">
          <input v-model="agreed" type="checkbox" />
          <span>
            Принимаю условия использования и политику конфиденциальности и согласен на обработку
            загруженных фото для создания видео.
          </span>
        </label>
        <p v-if="consentError" class="error">Не удалось сохранить согласие. Попробуйте ещё раз.</p>
        <button type="submit" class="cta" :disabled="!agreed || submitting">Продолжить</button>
      </form>
    </template>

    <template v-else>
      <header class="top">
        <span class="brand">AI Video</span>
        <button type="button" class="balance-chip" @click="showTopup = true">
          {{ wallet ? wallet.available : '…' }} кр.
          <span class="plus" aria-hidden="true">+</span>
        </button>
      </header>
      <p v-if="walletError" class="error">
        Не удалось загрузить данные.
        <button type="button" class="link" @click="loadAll">Повторить</button>
      </p>

      <!-- Top-up -->
      <section v-if="showTopup" class="screen">
        <button type="button" class="link back" @click="showTopup = false">← Назад</button>
        <h1>Пополнение</h1>
        <p class="muted">Чем больше пакет, тем выгоднее. Оплата звёздами Telegram.</p>
        <ul class="packs">
          <li v-for="p in packages" :key="p.code">
            <button
              type="button"
              class="pack"
              :class="{ on: p.code === selectedPack }"
              @click="selectedPack = p.code"
            >
              <span class="pack-credits">{{ p.credits }} кр.</span>
              <span class="pack-price">{{ p.xtrAmount }} ⭐</span>
              <span v-if="videosFor(p.credits) !== undefined" class="muted">
                ≈ {{ videosFor(p.credits) }} видео
              </span>
              <span v-if="bonusPercent(p) > 0" class="pack-badge">+{{ bonusPercent(p) }}%</span>
              <span v-if="bestPack && p.code === bestPack.code && bonusPercent(p) > 0" class="best">
                ЛУЧШАЯ ЦЕНА
              </span>
            </button>
          </li>
        </ul>
        <label class="check offer">
          <input v-model="offerAccepted" type="checkbox" />
          <span>Я согласен с политикой конфиденциальности и публичной офертой.</span>
        </label>
        <button
          type="button"
          class="cta"
          :disabled="!packToBuy || !offerAccepted || buying !== undefined"
          @click="buy"
        >
          {{ packToBuy ? `Пополнить на ${packToBuy.xtrAmount} ⭐` : 'Пополнить' }}
        </button>
        <p v-if="paymentNote === 'pending'" class="muted">Платёж получен, зачисляем кредиты…</p>
        <p v-else-if="paymentNote === 'cancelled'" class="muted">Оплата отменена.</p>
        <p v-else-if="paymentNote === 'failed'" class="error">
          Не удалось провести оплату. Попробуйте позже.
        </p>
      </section>

      <!-- Result of the last video -->
      <section v-else-if="showResult && current" class="screen">
        <template v-if="current.status === 'PROCESSING'">
          <h1>Видео создаётся</h1>
          <p class="muted">
            Обычно это занимает до минуты. Можно закрыть приложение: видео придёт в чат с ботом.
          </p>
          <div class="spinner" role="status" aria-label="Создаётся"></div>
        </template>
        <template v-else-if="current.status === 'DONE'">
          <h1>Видео отправлено в чат с ботом</h1>
          <p class="muted">
            Там его можно посмотреть, сохранить и переслать друзьям. Оно также останется в разделе
            «История».
          </p>
          <button type="button" class="cta" @click="again">Сделать ещё</button>
          <button type="button" class="ghost" @click="go('history')">Открыть историю</button>
        </template>
        <template v-else>
          <h1>Не получилось создать видео</h1>
          <p class="error">Кредиты возвращены на баланс.</p>
          <button type="button" class="cta" @click="again">Попробовать ещё раз</button>
        </template>
      </section>

      <!-- Template / create -->
      <section v-else-if="selected" class="screen">
        <button type="button" class="link back" :disabled="busy" @click="selected = undefined">
          ← Назад
        </button>
        <div v-if="chosen" class="hero">
          <TemplateTile class="hero-tile" :template="chosen" tabindex="-1" />
        </div>
        <h1>{{ chosen ? chosen.title : 'Своё видео' }}</h1>
        <p v-if="chosen?.description" class="muted">{{ chosen.description }}</p>
        <p v-else-if="!chosen" class="muted">Опишите, что должно происходить на видео.</p>

        <form class="create" @submit.prevent="createVideo">
          <div v-if="options" class="seg" role="group" aria-label="Длительность">
            <button
              v-for="d in options.durations"
              :key="d"
              type="button"
              class="seg-item"
              :class="{ on: d === duration }"
              :disabled="busy"
              @click="duration = d"
            >
              {{ d }} с · {{ options.prices[String(d)] }} кр.
            </button>
          </div>

          <div class="photo">
            <span class="photo-title">Ваше фото</span>
            <div class="slots">
              <button
                v-if="photoUrl"
                type="button"
                class="slot on"
                aria-label="Выбранное фото"
                @click="uploadInput?.click()"
              >
                <img :src="photoUrl" alt="" />
              </button>
              <button
                v-for="r in references"
                :key="r.id"
                type="button"
                class="slot"
                :class="{ on: photoReference?.id === r.id }"
                aria-label="Сохранённое фото"
                @click="chooseReference(r)"
              >
                <img v-if="referenceUrls[r.id]" :src="referenceUrls[r.id]" alt="" />
              </button>
              <button
                type="button"
                class="slot add"
                :disabled="busy"
                aria-label="Загрузить новое фото"
                @click="uploadInput?.click()"
              >
                <span aria-hidden="true">+</span>
              </button>
            </div>
            <input
              ref="uploadInput"
              class="hidden"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              :disabled="busy"
              @change="onFile"
            />
            <p class="muted small">
              Сохранённые фото (до {{ MAX_REFERENCES }}) можно использовать снова: раздел «Профиль».
              Загружайте только своё фото или фото человека, который согласен.
            </p>
          </div>

          <label v-if="!chosen" class="field">
            Описание (необязательно)
            <textarea v-model="prompt" rows="3" maxlength="2500" :disabled="busy"></textarea>
          </label>

          <p v-if="createError" class="error">{{ createError }}</p>
          <button type="submit" class="cta" :disabled="!hasPhoto || busy">
            Создать{{ price !== undefined ? ` за ${price} кредитов` : '' }}
          </button>
        </form>
      </section>

      <!-- Home -->
      <section v-else-if="tab === 'home'" class="screen">
        <div class="seg" role="group" aria-label="Тип">
          <button type="button" class="seg-item on">Видео</button>
          <button type="button" class="seg-item" disabled>Фото · скоро</button>
        </div>
        <p v-if="!templates.length && !model" class="muted">Шаблоны скоро появятся.</p>

        <template v-if="trending.length">
          <div class="row-head"><h2>Тренды</h2></div>
          <ul class="row">
            <li v-for="t in trending" :key="t.slug">
              <TemplateTile :template="t" @click="choose(t)" />
            </li>
          </ul>
        </template>

        <template v-for="c in categories" :key="c">
          <div class="row-head">
            <h2>{{ label(c) }}</h2>
            <button type="button" class="link" @click="openCategory(c)">все</button>
          </div>
          <ul class="row">
            <li v-for="t in byCategory(c)" :key="t.slug">
              <TemplateTile :template="t" @click="choose(t)" />
            </li>
          </ul>
        </template>
      </section>

      <!-- Create: the whole catalogue -->
      <section v-else-if="tab === 'create'" class="screen">
        <h1>Создать</h1>
        <div class="chips">
          <button
            v-for="c in ['all', ...categories]"
            :key="c"
            type="button"
            class="chip"
            :class="{ on: c === category }"
            @click="category = c"
          >
            {{ label(c) }}
          </button>
        </div>
        <ul class="grid">
          <li v-for="t in visible" :key="t.slug">
            <TemplateTile :template="t" @click="choose(t)" />
          </li>
          <li v-if="model">
            <button type="button" class="tile" @click="choose('custom')">
              <span class="cover custom"><span class="plain">своё описание</span></span>
              <span class="tile-title">Своё видео</span>
            </button>
          </li>
        </ul>
      </section>

      <!-- History -->
      <section v-else-if="tab === 'history'" class="screen">
        <h1>История</h1>
        <p v-if="!history.length" class="muted">Здесь появятся ваши видео.</p>
        <ul class="history">
          <li v-for="g in history" :key="g.id" class="history-row">
            <span class="history-main">
              <span class="history-title">{{ templateTitle(g) }}</span>
              <span class="muted small"
                >{{ dateLabel(g.createdAt) }} · {{ g.durationSeconds }} с</span
              >
            </span>
            <span class="status" :class="g.status.toLowerCase()">{{
              STATUS_LABELS[g.status]
            }}</span>
          </li>
        </ul>
      </section>

      <!-- Profile -->
      <section v-else class="screen">
        <h1>Профиль</h1>
        <div class="card">
          <p class="eyebrow">БАЛАНС</p>
          <p class="balance">{{ wallet ? wallet.available : '…' }} <span>кредитов</span></p>
          <button type="button" class="cta" @click="showTopup = true">Пополнить</button>
        </div>

        <p class="eyebrow">МОЙ РЕФЕРЕНС</p>
        <div class="card">
          <div class="card-head">
            <strong>Мои фото</strong>
            <span class="muted">{{ references.length }} / {{ MAX_REFERENCES }}</span>
          </div>
          <p class="muted small">
            Сохраните до {{ MAX_REFERENCES }} своих фото, чтобы не загружать их каждый раз.
          </p>
          <div class="slots">
            <div v-for="r in references" :key="r.id" class="slot filled">
              <img v-if="referenceUrls[r.id]" :src="referenceUrls[r.id]" alt="" />
              <button
                type="button"
                class="remove"
                aria-label="Удалить фото"
                :disabled="referenceBusy"
                @click="removeReference(r)"
              >
                ×
              </button>
            </div>
            <button
              v-if="references.length < MAX_REFERENCES"
              type="button"
              class="slot add"
              :disabled="referenceBusy"
              aria-label="Добавить фото"
              @click="referenceInput?.click()"
            >
              <span aria-hidden="true">+</span>
            </button>
          </div>
          <input
            ref="referenceInput"
            class="hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            @change="saveReference"
          />
          <p v-if="referenceError" class="error small">{{ referenceError }}</p>
          <p class="muted small">
            Загружайте только своё фото или фото человека, который согласен. Удалённое фото
            стирается из хранилища; если по нему создавалось видео, оно хранится ещё не дольше 30
            дней.
          </p>
        </div>
        <button type="button" class="row-link" @click="go('history')">История генераций</button>
      </section>

      <TabBar :active="activeTab" @select="go" />
    </template>
  </main>
</template>

<style>
:root {
  color-scheme: dark;
  font-family:
    Inter,
    system-ui,
    -apple-system,
    'Segoe UI',
    Roboto,
    sans-serif;
  --bg: #0b0f17;
  --surface: #151c29;
  --border: #232c3d;
  --text: #f2f4f8;
  --muted: #8a94a8;
  --grad: linear-gradient(135deg, #6d4aff, #d63384);
}
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
}
button {
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.shell {
  max-width: 480px;
  margin: 0 auto;
  padding: 16px;
}
.shell.padded {
  padding: 0 0 88px;
}
.brand {
  font-size: 20px;
  font-weight: 700;
  margin: 0;
}
h1 {
  font-size: 24px;
  margin: 8px 0;
}
h2 {
  font-size: 18px;
  margin: 0;
}
.muted {
  color: var(--muted);
}
.small {
  font-size: 12px;
  line-height: 1.4;
}
.error {
  color: #ff7a8a;
}
.hidden {
  display: none;
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 16px 8px;
}
.balance-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 6px 6px 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-weight: 600;
}
.plus {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--grad);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
}
.screen {
  padding: 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cta {
  width: 100%;
  min-height: 52px;
  border: 0;
  border-radius: 14px;
  background: var(--grad);
  color: #fff;
  font-size: 16px;
  font-weight: 700;
}
.ghost,
.row-link {
  width: 100%;
  min-height: 48px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-weight: 600;
  text-align: center;
}
.row-link {
  text-align: left;
  padding: 0 14px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.link {
  width: auto;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font-weight: 600;
  min-height: 44px;
  text-align: left;
}
.back {
  align-self: flex-start;
  color: #c9d0de;
  font-size: 15px;
}
.check {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin: 12px 0;
}
.offer {
  padding: 12px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 12px;
  line-height: 1.4;
  color: #c9d0de;
}
.seg {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.seg-item {
  flex: 1;
  min-height: 40px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
}
.seg-item.on {
  background: var(--grad);
  color: #fff;
}
.row-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 8px;
}
.row {
  list-style: none;
  margin: 0 -16px;
  padding: 0 16px 4px;
  display: flex;
  gap: 12px;
  overflow-x: auto;
}
.row > li {
  flex: none;
  width: 136px;
}
.grid {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 12px;
}
.chips {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
}
.chip {
  flex: none;
  padding: 9px 14px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: #c9d0de;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}
.chip.on {
  background: #fff;
  color: var(--bg);
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
}
.cover {
  position: relative;
  display: block;
  aspect-ratio: 3 / 4;
  border-radius: 16px;
  overflow: hidden;
}
.cover.custom {
  background: var(--surface);
  border: 1px dashed #3a465e;
  display: flex;
  align-items: center;
  justify-content: center;
}
.plain {
  color: var(--muted);
  font-size: 13px;
}
.preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.tile-icon {
  position: absolute;
  left: 8px;
  top: 8px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}
.tile-title {
  font-size: 14px;
  font-weight: 600;
}
.hero {
  width: 200px;
  align-self: center;
}
.hero-tile {
  pointer-events: none;
}
.hero-tile .tile-title {
  display: none;
}
.photo {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.photo-title {
  font-size: 14px;
  font-weight: 600;
}
.slots {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.slot {
  position: relative;
  width: 76px;
  height: 76px;
  padding: 0;
  border-radius: 14px;
  border: 2px solid transparent;
  background: var(--surface);
  overflow: hidden;
}
.slot img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.slot.on {
  border-color: #fff;
}
.slot.add {
  border: 1px dashed #3a465e;
  color: var(--muted);
  font-size: 28px;
}
.remove {
  position: absolute;
  right: 4px;
  top: 4px;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  line-height: 1;
}
.create {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 14px;
}
.field textarea {
  font: inherit;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
}
.packs {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.pack {
  position: relative;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px;
  box-sizing: border-box;
  border-radius: 16px;
  border: 1px solid var(--border);
  background: var(--surface);
  text-align: left;
}
.pack.on {
  border: 2px solid #fff;
  padding: 13px;
}
.pack-credits {
  font-size: 22px;
  font-weight: 700;
}
.pack-price {
  font-size: 13px;
  font-weight: 600;
  color: #c9d0de;
}
.pack-badge {
  position: absolute;
  top: 10px;
  right: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: #d63384;
  font-size: 11px;
  font-weight: 700;
}
.best {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  border-radius: 18px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.card p {
  margin: 0;
}
.card-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}
.eyebrow {
  margin: 8px 0 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--muted);
}
.balance {
  font-size: 34px;
  font-weight: 700;
}
.balance span {
  font-size: 16px;
  color: #c9d0de;
}
.history {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.history-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.history-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.history-title {
  font-size: 15px;
  font-weight: 600;
}
.status {
  font-size: 12px;
  font-weight: 600;
  text-align: right;
  max-width: 110px;
}
.status.done {
  color: #5bd99a;
}
.status.processing {
  color: #ffc857;
}
.status.failed {
  color: #ff7a8a;
}
.spinner {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 4px solid var(--border);
  border-top-color: #fff;
  animation: spin 1s linear infinite;
  align-self: center;
  margin: 24px 0;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: 68px;
  padding-bottom: env(safe-area-inset-bottom, 0);
  display: flex;
  justify-content: space-around;
  align-items: center;
  background: #0f1420;
  border-top: 1px solid var(--border);
}
.tab {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 64px;
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
}
.tab.on {
  color: #fff;
}
</style>
