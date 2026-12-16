<script setup lang="ts">
import type { Component } from "vue";

// The one look for "there is nothing here": an icon, what is missing, and what to do about it.
// large: for a whole pane with nothing else on it. It takes the space left to it and sits in the middle,
// so whatever holds it is a column. The slot is for a button that does something about it.
defineProps<{ icon: Component; title: string; hint?: string; large?: boolean }>();
</script>

<template>
  <div class="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center" data-empty>
    <component :is="icon" class="mb-3 text-slate-300" :class="large ? 'h-20 w-20' : 'h-10 w-10'" aria-hidden="true" />
    <p class="text-sm font-medium text-slate-600">{{ title }}</p>
    <p v-if="hint" class="mt-1 max-w-xs text-xs text-ink-muted">{{ hint }}</p>
    <div v-if="$slots.default" class="mt-3"><slot /></div>
  </div>
</template>
