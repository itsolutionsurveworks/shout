<script setup lang="ts">
// The one main button of a sign-in page card. It keeps bg-emerald-600, which style.css brightens on hover
// in dark mode.
withDefaults(defineProps<{ type?: "submit" | "button"; loading?: boolean }>(), { type: "submit", loading: false });
</script>

<template>
  <button :type="type" :disabled="loading" :aria-busy="loading || undefined"
    class="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-600 py-2.5 text-sm font-semibold text-on-accent shadow-sm transition hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50">
    <span v-if="loading" class="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
    <slot />
  </button>
</template>
