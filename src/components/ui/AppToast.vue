<script setup lang="ts">
import { ShieldAlert } from "lucide-vue-next";
import type { Toast } from "../../lib/toast";

defineProps<{ toast: Toast | null }>();
</script>

<template>
  <!-- The live region stays in the page so screen readers announce each new message. -->
  <div class="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-4" role="status" aria-live="polite">
    <Transition enter-active-class="transition duration-150" enter-from-class="translate-y-2 opacity-0"
      leave-active-class="transition duration-150" leave-to-class="opacity-0">
      <div v-if="toast" class="flex max-w-full items-center gap-2 rounded-lg px-4 py-2.5 text-sm text-white shadow-lg"
        :class="toast.tone === 'warn' ? 'bg-amber-500' : 'bg-neutral-800'">
        <ShieldAlert v-if="toast.tone === 'warn'" class="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ toast.text }}</span>
      </div>
    </Transition>
  </div>
</template>
