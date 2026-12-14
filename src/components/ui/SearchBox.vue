<script setup lang="ts">
import { Search, X } from "lucide-vue-next";

// The search / filter box used in section toolbars. Enter submits the surrounding form, if any.
const model = defineModel<string>({ required: true });
defineProps<{ placeholder: string }>();
</script>

<template>
  <div class="relative min-w-0">
    <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
    <input v-model="model" :placeholder="placeholder" :aria-label="placeholder"
      class="h-control w-full rounded-md border border-line bg-surface pl-8 pr-7 text-xs placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
    <button v-if="model" type="button" title="Clear" aria-label="Clear search" @click="model = ''"
      class="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-faint hover:bg-slate-100 hover:text-slate-700">
      <X class="h-3.5 w-3.5" />
    </button>
  </div>
</template>
