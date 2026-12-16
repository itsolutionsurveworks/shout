<script setup lang="ts">
// The sign-in page's card, shaped like one of the app's bubbles with its tail toward the logo. The card
// stays while what it holds changes. It has one size for sign-in, the first step and the payment screen,
// so changing between them moves nothing; only a taller step or an extra line makes its height glide.
import { onMounted, onUnmounted, ref } from "vue";

const frame = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
let watcher: ResizeObserver | undefined;
onMounted(() => {
  // The first height replaces "auto", so nothing moves; every later one is a change to glide to.
  watcher = new ResizeObserver(() => { frame.value!.style.height = `${body.value!.offsetHeight}px`; });
  watcher.observe(body.value!);
});
onUnmounted(() => watcher?.disconnect());
</script>

<template>
  <div class="auth-card relative m-auto w-full max-w-[360px] rounded-2xl bg-surface shadow-lg min-[720px]:rounded-tl-none min-[720px]:shadow-xl">
    <span aria-hidden="true" class="absolute -left-3 top-0 h-4 w-[calc(0.75rem+1px)] bg-surface [clip-path:polygon(0_0,100%_0,100%_100%)] max-[719px]:hidden" />
    <div ref="frame" class="auth-glide overflow-clip rounded-2xl">
      <div ref="body" class="flex min-h-[21.5rem] flex-col justify-center">
        <slot />
      </div>
    </div>
  </div>
</template>
