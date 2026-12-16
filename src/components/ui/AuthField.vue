<script setup lang="ts">
// A box on the sign-in page: its name above, a small picture inside, and one line below for a hint or
// what is wrong. Other attributes and listeners go to the input.
import { ref, type Component } from "vue";
import { Check } from "lucide-vue-next";

defineOptions({ inheritAttrs: false });
defineProps<{ id: string; label: string; icon?: Component; hint?: string; met?: boolean; error?: string; errorName?: string }>();
const model = defineModel<string | number>();

const input = ref<HTMLInputElement | null>(null);
defineExpose({ focus: () => input.value?.focus(), select: () => input.value?.select() });
</script>

<template>
  <div>
    <label :for="id" class="mb-1 block text-xs font-medium text-ink-muted">{{ label }}</label>
    <div class="flex items-center rounded-lg border bg-slate-100 focus-within:bg-surface focus-within:ring-1"
      :class="error ? 'border-red-500 focus-within:ring-red-500' : 'border-slate-300 focus-within:border-emerald-500 focus-within:ring-emerald-500'">
      <slot name="leading">
        <component :is="icon" v-if="icon" class="ml-3 h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
      </slot>
      <input :id="id" ref="input" v-model="model" v-bind="$attrs" :aria-invalid="!!error" :aria-describedby="error || hint ? `${id}-note` : undefined"
        class="w-full min-w-0 flex-1 rounded-lg bg-transparent px-2.5 py-1.5 text-sm focus:outline-none" />
      <slot name="trailing" />
    </div>
    <p v-if="error" :id="`${id}-note`" :data-error="errorName" class="mt-1 text-xs text-red-700 dark:text-red-400">{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-note`" class="mt-1 flex items-center gap-1 text-xs" :class="met ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-faint'">
      <Check v-if="met" class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{{ hint }}
    </p>
  </div>
</template>
