<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ApiError, createApiClient, type ApiClient, type Session } from './api';
import { getWebApp } from './telegram';

type View = 'loading' | 'outside' | 'blocked' | 'error' | 'consent' | 'ready';

const view = ref<View>('loading');
const session = ref<Session>();
const agreed = ref(false);
const submitting = ref(false);
const consentError = ref(false);
let client: ApiClient | undefined;

function show(s: Session) {
  session.value = s;
  view.value = s.consent.required ? 'consent' : 'ready';
}

async function start() {
  const webApp = getWebApp();
  if (!webApp) {
    view.value = 'outside';
    return;
  }
  webApp.ready();
  webApp.expand();
  client = createApiClient(webApp.initData);
  view.value = 'loading';
  try {
    show(await client.bootstrapSession());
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

    <p v-else-if="view === 'ready'">Всё готово. Создание видео появится в ближайшем обновлении.</p>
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
button:disabled {
  opacity: 0.5;
}
</style>
