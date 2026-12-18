<script setup lang="ts">
import { ref } from "vue";
import { X } from "lucide-vue-next";
import { useDialog } from "../../lib/dismiss";

// The shared modal shell. Esc and clicking the backdrop close it; see useDialog for focus handling.
// closable false: no ✕, for something that must not be lost by accident (the parent ignores `close`).
// A `hero` slot puts a band across the top, edge to edge, with the ✕ laid over it; the title row is then the band's job.
const props = withDefaults(defineProps<{ open: boolean; title: string; size?: "sm" | "md" | "lg"; closable?: boolean }>(), { size: "md", closable: true });
const emit = defineEmits<{ close: [] }>();

const panel = ref<HTMLElement | null>(null);
const widths = { sm: "w-[340px]", md: "w-[430px]", lg: "w-[590px]" };
useDialog(panel, () => props.open, () => emit("close"));
</script>

<template>
  <Teleport to="body">
    <Transition appear enter-active-class="transition-opacity duration-150" enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-150" leave-to-class="opacity-0">
      <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" @click.self="emit('close')">
        <div ref="panel" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1"
          class="flex max-h-[85vh] max-w-full flex-col rounded-2xl bg-surface text-slate-800 shadow-xl focus:outline-none"
          :class="[widths[size], $slots.hero ? 'overflow-hidden' : 'p-6']">
          <div v-if="$slots.hero" class="relative shrink-0">
            <slot name="hero" />
            <button v-if="closable" type="button" class="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-md text-white/80 hover:bg-white/20 hover:text-white"
              aria-label="Close" title="Close" @click="emit('close')"><X class="h-4 w-4" /></button>
          </div>
          <div class="flex min-h-0 flex-1 flex-col" :class="{ 'p-6': $slots.hero }">
            <div v-if="!$slots.hero" class="mb-4 flex items-center justify-between gap-3">
              <h2 class="min-w-0 text-base font-semibold">{{ title }}</h2>
              <button v-if="closable" type="button" class="-mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"
                aria-label="Close" title="Close" @click="emit('close')"><X class="h-4 w-4" /></button>
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto"><slot /></div>
            <div v-if="$slots.footer" class="mt-5 flex justify-end gap-2"><slot name="footer" /></div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
