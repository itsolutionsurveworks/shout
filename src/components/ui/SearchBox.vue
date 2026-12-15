<script setup lang="ts">
import { Search, X } from "lucide-vue-next";

// The one search box of the app. It sits at the left of its toolbar and is 271px wide (or
// w-full in a w-[290px] column: p-2 plus the 1px divider), so every screen looks the same. The chat
// list can be resized, and its box stretches with it.
// action: label of a button shown inside the box once there is text, for searches that run on request.
// It submits the surrounding form, as Enter does.
const model = defineModel<string>({ required: true });
defineProps<{ placeholder: string; action?: string; busy?: boolean }>();
</script>

<template>
  <div class="group/search relative min-w-0 shrink-0">
    <input v-model="model" :placeholder="placeholder" :aria-label="placeholder"
      class="h-control w-full rounded-full border border-transparent bg-slate-100 pl-9 text-sm transition placeholder:text-slate-500 hover:border-line focus:border-emerald-500 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-emerald-500/20"
      :class="model && action ? 'pr-28' : 'pr-9'" />
    <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint transition-colors group-focus-within/search:text-emerald-600 dark:group-focus-within/search:text-emerald-400" />
    <span v-if="model" class="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1">
      <button type="button" title="Clear" aria-label="Clear search" @click="model = ''"
        class="rounded-full p-1 text-ink-faint hover:bg-slate-200 hover:text-ink">
        <X class="h-3.5 w-3.5" />
      </button>
      <button v-if="action" type="submit" :disabled="busy" :aria-busy="busy || undefined"
        class="flex h-6 items-center gap-1 rounded-full bg-emerald-600 px-2.5 text-xs font-semibold text-on-accent hover:brightness-110">
        <span v-if="busy" class="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
        {{ action }}
      </button>
    </span>
  </div>
</template>
