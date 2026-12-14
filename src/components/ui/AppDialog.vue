<script setup lang="ts">
import { ref } from "vue";
import { useDialog } from "../../lib/dismiss";

// The shared modal shell. Esc and clicking the backdrop close it; see useDialog for focus handling.
const props = withDefaults(defineProps<{ open: boolean; title: string; size?: "sm" | "md" | "lg" }>(), { size: "md" });
const emit = defineEmits<{ close: [] }>();

const panel = ref<HTMLElement | null>(null);
const widths = { sm: "w-[300px]", md: "w-[380px]", lg: "w-[520px]" };
useDialog(panel, () => props.open, () => emit("close"));
</script>

<template>
  <Teleport to="body">
    <Transition enter-active-class="transition-opacity duration-150" enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-150" leave-to-class="opacity-0">
      <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" @click.self="emit('close')">
        <div ref="panel" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1"
          class="flex max-h-[85vh] max-w-full flex-col rounded-2xl bg-white p-6 text-slate-800 shadow-xl focus:outline-none"
          :class="widths[size]">
          <h2 class="mb-4 text-lg font-semibold">{{ title }}</h2>
          <div class="min-h-0 flex-1 overflow-y-auto"><slot /></div>
          <div v-if="$slots.footer" class="mt-5 flex justify-end gap-2"><slot name="footer" /></div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
