<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  ApiError,
  createApiClient,
  type ApiClient,
  type Session,
  type TopupPackage,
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
let client: ApiClient | undefined;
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

async function show(s: Session) {
  session.value = s;
  view.value = s.consent.required ? 'consent' : 'ready';
  if (view.value === 'ready') await loadWallet();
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
    await loadWallet();
  } catch {
    consentError.value = true;
  } finally {
    submitting.value = false;
  }
}

onMounted(start);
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

      <p class="muted">Создание видео появится в ближайшем обновлении.</p>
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
