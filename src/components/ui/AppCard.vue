<script setup lang="ts">
// A white bordered panel. The header (icon, title, description, actions) is optional; the body is the
// default slot and is not padded here, so each card keeps its own spacing.
withDefaults(defineProps<{ title?: string; bordered?: boolean }>(), { bordered: true });
</script>

<template>
  <section class="rounded-xl border border-slate-200 bg-white shadow-sm">
    <header v-if="title || $slots.description || $slots.actions"
      :class="['flex items-center gap-2 px-4 py-2.5', bordered ? 'border-b border-slate-100' : '']">
      <span v-if="$slots.icon" class="flex h-6 w-6 shrink-0 items-center justify-center text-emerald-700">
        <slot name="icon" />
      </span>
      <div class="min-w-0 flex-1">
        <h2 v-if="title" class="text-sm font-semibold text-slate-900">{{ title }}</h2>
        <slot name="description" />
      </div>
      <slot name="actions" />
    </header>
    <slot />
  </section>
</template>
