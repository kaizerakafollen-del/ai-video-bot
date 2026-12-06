<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  ApiError,
  createApiClient,
  type ApiClient,
  type Generation,
  type Session,
  type Template,
  type TopupPackage,
  type VideoModel,
  type Wallet,
} from './api';
import { getWebApp } from './telegram';

type View = 'loading' | 'outside' | 'blocked' | 'error' | 'consent' | 'ready';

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
/** Undefined = the catalogue; 'custom' = free-form description; otherwise a catalogue template. */
const selected = ref<'custom' | Template>();
const category = ref('all');
const file = ref<File>();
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

async function loadWallet() {
  if (!client) return;
  walletError.value = false;
  try {
    const [w, p] = await Promise.all([client.getWallet(), client.getPackages()]);
    wallet.value = w;
    packages.value = p;
  } catch {
    walletError.value = true;
  }
}

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Все',
  dance: 'Танцы',
  meme: 'Мемы',
  transform: 'Превращения',
  adventure: 'Приключения',
};
const categories = computed(() => ['all', ...new Set(templates.value.map((t) => t.category))]);
const visible = computed(() =>
  category.value === 'all'
    ? templates.value
    : templates.value.filter((t) => t.category === category.value),
);
/** The catalogue is the home screen; without templates the free-form form is shown directly. */
const mode = computed<'catalogue' | 'form' | undefined>(() => {
  if (selected.value) return 'form';
  if (templates.value.length > 0) return 'catalogue';
  return model.value ? 'form' : undefined;
});
const chosen = computed(() => (typeof selected.value === 'object' ? selected.value : undefined));
const options = computed(() => chosen.value ?? model.value);
const price = computed(() => options.value?.prices[String(duration.value)]);
const fromPrice = (t: Template) => Math.min(...Object.values(t.prices));
/** Slugs whose preview image is missing: they keep the gradient tile. */
const noPreview = reactive<Record<string, true>>({});
const cover = (slug: string) => {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `linear-gradient(150deg, hsl(${h} 85% 62%), hsl(${(h + 55) % 360} 70% 42%))`;
};

function choose(next: 'custom' | Template) {
  selected.value = next;
  createError.value = undefined;
  file.value = undefined;
  const durations = (typeof next === 'object' ? next : model.value)?.durations ?? [5];
  if (!durations.includes(duration.value)) duration.value = durations[0] ?? 5;
}
const busy = computed(() => creating.value || current.value?.status === 'PROCESSING');

const CREATE_ERRORS: Record<string, string> = {
  insufficient_funds: 'Недостаточно кредитов. Пополните баланс.',
  too_many_active: 'Уже идёт создание видео. Дождитесь результата.',
  invalid_image: 'Не удалось прочитать фото. Подойдут JPEG, PNG или WebP.',
  image_too_large: 'Фото слишком большое.',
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
      schedulePoll(active.id);
    }
  } catch {
    // The wallet block shows its own error; the form simply stays hidden without a model.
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

function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0];
}

async function createVideo() {
  if (!client || !file.value || busy.value) return;
  creating.value = true;
  createError.value = undefined;
  current.value = undefined;
  try {
    const assetId = await client.uploadImage(file.value);
    const g = await client.createGeneration({
      assetId,
      ...(!chosen.value && prompt.value.trim() ? { prompt: prompt.value.trim() } : {}),
      durationSeconds: duration.value,
      ...(chosen.value ? { templateSlug: chosen.value.slug } : {}),
      requestId: crypto.randomUUID(),
    });
    current.value = g;
    file.value = undefined;
    prompt.value = '';
    await loadWallet();
    schedulePoll(g.id);
  } catch (err) {
    createError.value = createErrorText(err);
  } finally {
    creating.value = false;
  }
}

async function show(s: Session) {
  session.value = s;
  view.value = s.consent.required ? 'consent' : 'ready';
  if (view.value === 'ready') await Promise.all([loadWallet(), loadGenerations()]);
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

async function buy(code: string) {
  if (!client || !webApp || buying.value) return;
  buying.value = code;
  paymentNote.value = undefined;
  try {
    const url = await client.createInvoice(code);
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
    await Promise.all([loadWallet(), loadGenerations()]);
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
});
</script>

<template>
  <main class="shell">
    <h1>AI Video</h1>

    <p v-if="view === 'loading'">Загрузка…</p>

    <p v-else-if="view === 'outside'">
      Откройте это приложение из Telegram: отправьте боту /start.
    </p>

    <p v-else-if="view === 'blocked'">
      Доступ к сервису ограничен. Если это ошибка, напишите в поддержку.
    </p>

    <template v-else-if="view === 'error'">
      <p>Не удалось подключиться к серверу.</p>
      <button type="button" @click="start">Повторить</button>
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
      <button type="submit" :disabled="!agreed || submitting">Продолжить</button>
    </form>

    <template v-else-if="view === 'ready'">
      <section class="card">
        <p class="muted">Баланс</p>
        <p class="balance">{{ wallet ? wallet.available : '…' }} кредитов</p>
        <p v-if="walletError" class="error">
          Не удалось загрузить данные.
          <button type="button" class="link" @click="loadWallet">Повторить</button>
        </p>
      </section>

      <template v-if="mode">
        <template v-if="mode === 'catalogue'">
          <h2>Выберите шаблон</h2>
          <p class="muted">Выберите сюжет, загрузите своё фото, остальное сделаем мы.</p>
          <div class="chips">
            <button
              v-for="c in categories"
              :key="c"
              type="button"
              class="chip"
              :class="{ active: c === category }"
              @click="category = c"
            >
              {{ CATEGORY_LABELS[c] ?? c }}
            </button>
          </div>
          <ul class="templates">
            <li v-for="t in visible" :key="t.slug">
              <button type="button" class="tile" @click="choose(t)">
                <span class="cover" :style="{ background: cover(t.slug) }">
                  <img
                    v-if="!noPreview[t.slug]"
                    class="preview"
                    :src="`/previews/${t.slug}.jpg`"
                    alt=""
                    loading="lazy"
                    @error="noPreview[t.slug] = true"
                  />
                  <span class="badge">от {{ fromPrice(t) }} кр.</span>
                </span>
                <span class="tile-title">{{ t.title }}</span>
              </button>
            </li>
            <li v-if="model">
              <button type="button" class="tile" @click="choose('custom')">
                <span class="cover custom"><span class="badge">своё описание</span></span>
                <span class="tile-title">Своё видео</span>
              </button>
            </li>
          </ul>
        </template>

        <template v-else>
          <button type="button" class="link back" :disabled="busy" @click="selected = undefined">
            ← Все шаблоны
          </button>
          <h2>{{ chosen ? chosen.title : 'Своё видео' }}</h2>
          <p v-if="chosen?.description" class="muted">{{ chosen.description }}</p>
          <form class="create" @submit.prevent="createVideo">
            <label>
              Ваше фото
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                :disabled="busy"
                @change="onFile"
              />
            </label>
            <label v-if="!chosen">
              Описание (необязательно)
              <textarea v-model="prompt" rows="3" maxlength="2500" :disabled="busy"></textarea>
            </label>
            <label v-if="options">
              Длительность
              <select v-model.number="duration" :disabled="busy">
                <option v-for="d in options.durations" :key="d" :value="d">
                  {{ d }} с — {{ options.prices[String(d)] }} кредитов
                </option>
              </select>
            </label>
            <p class="muted">Загружайте только своё фото или фото человека, который согласен.</p>
            <button type="submit" :disabled="!file || busy">
              Создать{{ price !== undefined ? ` за ${price} кредитов` : '' }}
            </button>
          </form>
        </template>

        <p v-if="createError" class="error">{{ createError }}</p>
        <p v-if="current?.status === 'PROCESSING'" class="muted">
          Видео создаётся, обычно это занимает до минуты…
        </p>
        <p v-else-if="current?.status === 'DONE'">Готово! Видео отправлено вам в чат с ботом.</p>
        <p v-else-if="current?.status === 'FAILED'" class="error">
          Не удалось создать видео. Кредиты возвращены на баланс.
        </p>

        <template v-if="history.length">
          <h2>История</h2>
          <ul class="history">
            <li v-for="g in history" :key="g.id">
              {{ new Date(g.createdAt).toLocaleString() }} · {{ g.durationSeconds }} с ·
              {{ g.status === 'DONE' ? 'готово' : g.status === 'FAILED' ? 'ошибка' : 'в работе' }}
            </li>
          </ul>
        </template>
      </template>

      <h2>Пополнить</h2>
      <ul class="packages">
        <li v-for="p in packages" :key="p.code">
          <button type="button" :disabled="buying !== undefined" @click="buy(p.code)">
            {{ p.name }}: {{ p.credits }} кредитов за {{ p.xtrAmount }} ⭐
          </button>
        </li>
      </ul>
      <p v-if="paymentNote === 'pending'" class="muted">Платёж получен, зачисляем кредиты…</p>
      <p v-else-if="paymentNote === 'cancelled'" class="muted">Оплата отменена.</p>
      <p v-else-if="paymentNote === 'failed'" class="error">
        Не удалось провести оплату. Попробуйте позже.
      </p>
    </template>
  </main>
</template>

<style>
:root {
  color-scheme: light dark;
  font-family:
    system-ui,
    -apple-system,
    'Segoe UI',
    Roboto,
    sans-serif;
}
body {
  margin: 0;
  background: var(--tg-theme-bg-color, Canvas);
  color: var(--tg-theme-text-color, CanvasText);
}
.shell {
  max-width: 480px;
  margin: 0 auto;
  padding: 24px 16px;
}
.muted {
  color: var(--tg-theme-hint-color, GrayText);
  font-size: 0.9em;
}
.error {
  color: #c62828;
}
.check {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin: 16px 0;
}
button {
  width: 100%;
  padding: 12px;
  border: 0;
  border-radius: 8px;
  font-size: 1em;
  background: var(--tg-theme-button-color, #2481cc);
  color: var(--tg-theme-button-text-color, #fff);
}
.card {
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--tg-theme-secondary-bg-color, rgba(128, 128, 128, 0.12));
}
.card p {
  margin: 4px 0;
}
.balance {
  font-size: 1.6em;
  font-weight: 600;
}
.packages {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 8px;
}
.create {
  display: grid;
  gap: 12px;
}
.create label {
  display: grid;
  gap: 4px;
  font-size: 0.9em;
}
.create textarea,
.create select {
  font: inherit;
  padding: 8px;
  border-radius: 8px;
}
.chips {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 8px;
}
.chip {
  width: auto;
  flex: none;
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 0.9em;
  background: var(--tg-theme-secondary-bg-color, rgba(128, 128, 128, 0.18));
  color: var(--tg-theme-text-color, inherit);
}
.chip.active {
  background: var(--tg-theme-button-color, #2481cc);
  color: var(--tg-theme-button-text-color, #fff);
}
.templates {
  list-style: none;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 12px;
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  background: none;
  color: inherit;
  text-align: left;
}
.cover {
  position: relative;
  display: block;
  aspect-ratio: 4 / 3;
  border-radius: 16px;
  overflow: hidden;
}
.preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover.custom {
  background: var(--tg-theme-secondary-bg-color, rgba(128, 128, 128, 0.18));
}
.badge {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 0.75em;
  font-weight: 600;
  background: #fff;
  color: #111;
}
.tile-title {
  font-weight: 600;
}
.back {
  display: inline-block;
  min-height: 44px;
}
.history {
  list-style: none;
  padding: 0;
  font-size: 0.9em;
}
.link {
  width: auto;
  padding: 0;
  background: none;
  color: var(--tg-theme-link-color, #2481cc);
  text-decoration: underline;
}
button:disabled {
  opacity: 0.5;
}
</style>
