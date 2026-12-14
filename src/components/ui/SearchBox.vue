<script setup lang="ts">
import { Search, X } from "lucide-vue-next";

// The one search box of the app. It sits at the left of its toolbar and is 240px wide (w-60, or
// w-full in a w-[257px] column: p-2 plus the 1px divider), so every screen looks the same. The chat
// list can be resized, and its box stretches with it.
// action: label of a button shown inside the box once there is text, for searches that run on request.
// It submits the surrounding form, as Enter does.
const model = defineModel<string>({ required: true });
defineProps<{ placeholder: string; action?: string; busy?: boolean }>();
</script>

<template>
  <div class="relative min-w-0 shrink-0">
    <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
    <input v-model="model" :placeholder="placeholder" :aria-label="placeholder"
      class="h-control w-full rounded-md border border-line bg-surface pl-8 text-xs placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
      :class="model && action ? 'pr-24' : 'pr-7'" />
    <span v-if="model" class="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1">
      <button type="button" title="Clear" aria-label="Clear search" @click="model = ''"
        class="rounded p-0.5 text-ink-faint hover:bg-surface-muted hover:text-ink">
        <X class="h-3.5 w-3.5" />
      </button>
      <button v-if="action" type="submit" :disabled="busy" :aria-busy="busy || undefined"
        class="flex h-6 items-center gap-1 rounded bg-emerald-600 px-2 text-2xs font-semibold text-white hover:brightness-110">
        <span v-if="busy" class="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
        {{ action }}
      </button>
    </span>
  </div>
</template>
