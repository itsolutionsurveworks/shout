<script setup lang="ts">
// Gray placeholder rows while a list is being fetched for the first time (later the saved copy shows).
// They stop pulsing when Windows asks for reduced motion.
withDefaults(defineProps<{ rows?: number }>(), { rows: 5 });
</script>

<template>
  <div role="status" aria-label="Loading" class="animate-pulse">
    <div v-for="i in rows" :key="i" class="flex items-center gap-2.5 px-3 py-2.5">
      <span class="h-9 w-9 shrink-0 rounded-full bg-slate-200" />
      <span class="min-w-0 flex-1 space-y-2">
        <span class="block h-3 rounded bg-slate-200" :style="{ width: `${35 + ((i * 17) % 30)}%` }" />
        <span class="block h-2.5 rounded bg-slate-100" :style="{ width: `${55 + ((i * 13) % 35)}%` }" />
      </span>
    </div>
  </div>
</template>
