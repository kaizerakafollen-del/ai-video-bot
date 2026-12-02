<script setup lang="ts">
import { onMounted, ref } from 'vue';

// Phase 2 shell: proves static hosting + /api routing through the reverse proxy.
// Telegram WebApp SDK, initData auth and real screens arrive in Phase 3.
type Status = 'loading' | 'ok' | 'error';
const api = ref<Status>('loading');
const version = ref('');

onMounted(async () => {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { version: string };
    version.value = body.version;
    api.value = 'ok';
  } catch {
    api.value = 'error';
  }
});
</script>

<template>
  <main class="shell">
    <h1>AI Video</h1>
    <p>Mini App — в разработке.</p>
    <p class="status" :data-status="api">
      API:
      <span v-if="api === 'loading'">проверка…</span>
      <span v-else-if="api === 'ok'">доступен (v{{ version }})</span>
      <span v-else>недоступен</span>
    </p>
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
.shell {
  max-width: 480px;
  margin: 0 auto;
  padding: 24px 16px;
}
.status[data-status='ok'] span {
  color: #2e7d32;
}
.status[data-status='error'] span {
  color: #c62828;
}
</style>
