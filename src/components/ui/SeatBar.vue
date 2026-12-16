<script setup lang="ts">
// How full an organization is, as a small bar beside the words that say it. Nothing when there is no limit.
defineProps<{ used: number; total: number | null }>();
</script>

<template>
  <span v-if="total !== null" class="inline-block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
    <span class="block h-full rounded-full" :class="used >= total ? 'bg-amber-500' : 'bg-emerald-500'"
      :style="{ width: `${Math.min(100, total ? (used / total) * 100 : 100)}%` }" />
  </span>
</template>
