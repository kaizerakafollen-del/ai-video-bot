<script setup lang="ts">
import { ref } from 'vue';
import type { Template } from './api';

defineProps<{ template: Template }>();

/** The preview file is optional: without it the tile keeps its gradient. */
const noPreview = ref(false);

function cover(slug: string): string {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `linear-gradient(150deg, hsl(${h} 85% 62%), hsl(${(h + 55) % 360} 70% 42%))`;
}
</script>

<template>
  <button type="button" class="tile">
    <span class="cover" :style="{ background: cover(template.slug) }">
      <img
        v-if="!noPreview"
        class="preview"
        :src="`/previews/${template.slug}.jpg`"
        alt=""
        loading="lazy"
        @error="noPreview = true"
      />
      <span class="tile-icon" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2">
          <rect x="3" y="6" width="13" height="12" rx="3" />
          <path d="M16 10l5-3v10l-5-3z" />
        </svg>
      </span>
    </span>
    <span class="tile-title">{{ template.title }}</span>
  </button>
</template>
