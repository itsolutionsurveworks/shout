<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { captionOf, gifUrl, imageSize, localCopies, photoBox } from "../lib/media";
import { useDialog } from "../lib/dismiss";

// zoomable: clicking a GIF opens it full size in a centered lightbox. Turned off where the
// GIF already shows at full size (the incoming shout popup).
const props = withDefaults(defineProps<{ text: string; textClass?: string; imgClass?: string; maxH?: number; zoomable?: boolean }>(), { zoomable: true });
const gif = computed(() => gifUrl(props.text));
// Photos carry their size, so the box is reserved (with a pulsing skeleton) until the image loads.
const size = computed(() => imageSize(props.text));
const caption = computed(() => captionOf(props.text));
const src = computed(() => (gif.value ? localCopies.get(gif.value) ?? gif.value : undefined));
const inMemory = () => localCopies.has(gifUrl(props.text) ?? "");
const loaded = ref(inMemory()); // no placeholder or fade for one already in memory
// A photo that fails to load has been removed by the weekly chat-photo cleanup.
const failed = ref(false);
watch(gif, () => { loaded.value = inMemory(); failed.value = false; });
function onImgError() {
  loaded.value = true;
  if (size.value) failed.value = true;
}
const boxStyle = computed(() => size.value ? photoBox(size.value.w, size.value.h, props.maxH) : undefined);
const capStyle = computed(() => props.maxH && !size.value ? { maxHeight: `${props.maxH}px` } : undefined);
const open = ref(false);
const preview = ref<HTMLElement | null>(null);
useDialog(preview, () => open.value, () => { open.value = false; });
// What makes a photo that opens larger work for the keyboard too.
const opener = computed(() => props.zoomable
  ? { tabindex: 0, role: "button", "aria-label": "Open photo", onClick: () => (open.value = true),
      onKeydown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open.value = true; } } }
  : {});
</script>

<template>
  <template v-if="gif">
    <div v-if="size && failed" class="max-w-full rounded-md bg-slate-200/70 px-3 py-2 text-sm italic text-slate-600"
      :class="imgClass?.includes('mx-auto') ? 'mx-auto' : ''" :style="{ minWidth: '96px' }">
      Photo cleared. Chat photos are deleted every Friday at 11:59 PM (PHT) to save space.
    </div>
    <div v-else-if="size" class="overflow-hidden rounded-md bg-slate-200/70" :class="[loaded ? '' : 'animate-pulse', imgClass?.includes('mx-auto') ? 'mx-auto' : '']"
      :style="boxStyle">
      <img :src="src" alt="Image" loading="lazy" referrerpolicy="no-referrer"
        class="h-full w-full object-contain transition-opacity duration-300" :class="[loaded ? 'opacity-100' : 'opacity-0', zoomable ? 'cursor-zoom-in' : '']"
        v-bind="opener" @load="loaded = true" @error="onImgError" />
    </div>
    <img v-else :src="src" alt="Image" loading="lazy" referrerpolicy="no-referrer" :style="capStyle"
      class="rounded-md object-contain" :class="[imgClass ?? 'max-h-56 max-w-full', zoomable ? 'cursor-zoom-in' : '']"
      v-bind="opener" />
    <!-- Teleported to the body and fixed, so it covers the whole app including the header. -->
    <Teleport to="body">
      <Transition name="gif-zoom">
        <div v-if="open && zoomable" ref="preview" class="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-6"
          role="dialog" aria-modal="true" aria-label="Image preview" tabindex="-1" @click.self="open = false">
          <button type="button" class="absolute right-4 top-4 rounded-full bg-white/90 px-3 py-1 text-sm font-medium text-neutral-800 shadow hover:bg-white"
            aria-label="Close" data-autofocus @click="open = false">Close</button>
          <img :src="src" alt="Image" referrerpolicy="no-referrer"
            class="max-h-full max-w-full rounded-lg object-contain shadow-2xl" @click="open = false" />
        </div>
      </Transition>
    </Teleport>
    <!-- The words sent with a photo, sharing their last line with whatever follows (the time). -->
    <div v-if="caption || $slots.default" class="mt-1.5 flex flex-wrap items-end justify-end gap-x-2">
      <p v-if="caption" class="mr-auto min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" :class="textClass">{{ caption }}</p>
      <slot />
    </div>
  </template>
  <template v-else>
    <p class="whitespace-pre-wrap [overflow-wrap:anywhere]" :class="textClass">{{ text }}</p>
    <slot />
  </template>
</template>

<style>
.gif-zoom-enter-active, .gif-zoom-leave-active { transition: opacity 0.2s ease; }
.gif-zoom-enter-active img, .gif-zoom-leave-active img { transition: transform 0.2s ease; }
.gif-zoom-enter-from, .gif-zoom-leave-to { opacity: 0; }
.gif-zoom-enter-from img, .gif-zoom-leave-to img { transform: scale(0.95); }
</style>
