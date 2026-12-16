<script setup lang="ts">
// An organization's initials in its tile, as beside the search boxes (OrgCard.vue).
import { initials } from "../../lib/avatar";

defineProps<{ name: string }>();
</script>

<template>
  <span aria-hidden="true" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-xs font-semibold text-emerald-800 dark:text-emerald-400">{{ initials(name) }}</span>
</template>
