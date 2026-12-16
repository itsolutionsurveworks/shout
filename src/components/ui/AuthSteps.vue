<script setup lang="ts">
// The numbered steps at the top of a sign-in page form.
import { Check } from "lucide-vue-next";

defineProps<{ steps: readonly string[]; current: number }>();
</script>

<template>
  <ol class="flex items-center gap-2 text-2xs" aria-label="Steps">
    <li v-for="(name, i) in steps" :key="name" class="flex items-center gap-1.5" :class="i < steps.length - 1 ? 'flex-1' : ''" :aria-current="current === i + 1 ? 'step' : undefined">
      <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-semibold"
        :class="current >= i + 1 ? 'bg-emerald-600 text-on-accent' : 'bg-slate-100 text-ink-faint'">
        <Check v-if="current > i + 1" class="h-3 w-3" aria-hidden="true" />
        <template v-else>{{ i + 1 }}</template>
      </span>
      <span :class="current === i + 1 ? 'font-semibold text-ink' : 'text-ink-faint'">{{ name }}</span>
      <span v-if="i < steps.length - 1" aria-hidden="true" class="h-px flex-1" :class="current > i + 1 ? 'bg-emerald-600' : 'bg-line'" />
    </li>
  </ol>
</template>
