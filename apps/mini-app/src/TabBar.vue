<script setup lang="ts">
import type { Tab } from './tabs';

defineProps<{ active: Tab }>();
const emit = defineEmits<{ select: [tab: Tab] }>();

const TABS: { id: Tab; label: string; path: string }[] = [
  {
    id: 'home',
    label: 'Главная',
    path: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  },
  { id: 'create', label: 'Создать', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8 12h8' },
  { id: 'history', label: 'История', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2' },
  {
    id: 'profile',
    label: 'Профиль',
    path: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7',
  },
];
</script>

<template>
  <nav class="tabbar" aria-label="Разделы">
    <button
      v-for="t in TABS"
      :key="t.id"
      type="button"
      class="tab"
      :class="{ on: t.id === active }"
      :aria-current="t.id === active ? 'page' : undefined"
      @click="emit('select', t.id)"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path :d="t.path" />
      </svg>
      {{ t.label }}
    </button>
  </nav>
</template>
