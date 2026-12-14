<script setup lang="ts">
import { computed } from "vue";

// One button for the whole app. Variants match the classes already used on screen.
// primary: solid green (Save, Send). secondary: white with a border. ghost: text only. danger: red.
const props = withDefaults(defineProps<{
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  type?: "button" | "submit";
  disabled?: boolean;
  loading?: boolean;
  title?: string;
}>(), { variant: "primary", size: "md", type: "button", disabled: false, loading: false });

const variants = {
  primary: "bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60",
  secondary: "border border-line bg-surface text-slate-600 hover:bg-slate-100 [.console_&]:text-ink [.console_&]:hover:bg-surface-muted",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
  danger: "bg-red-600 text-white hover:bg-red-700",
};
const sizes = {
  sm: "px-2.5 py-1 text-xs",
  md: "px-3.5 py-2 text-sm font-medium",
};
const classes = computed(() => [
  "inline-flex items-center justify-center gap-1.5 rounded-lg transition-colors",
  "disabled:cursor-not-allowed",
  variants[props.variant],
  sizes[props.size],
]);
</script>

<template>
  <button :type="type" :title="title" :disabled="disabled || loading" :class="classes" :aria-busy="loading || undefined">
    <span v-if="loading" class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
    <slot />
  </button>
</template>
