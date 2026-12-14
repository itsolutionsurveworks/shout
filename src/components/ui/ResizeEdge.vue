<script setup lang="ts">
import { ref } from "vue";

// The draggable right edge of a column (which must be `relative`). v-model is the width in pixels,
// kept between min and max. Double-click goes back to `start`; the arrow keys move it too.
const width = defineModel<number>({ required: true });
const props = defineProps<{ min: number; max: number; start: number; label: string }>();

const clamp = (w: number) => Math.min(props.max, Math.max(props.min, Math.round(w)));
const dragging = ref(false);

function startDrag(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement;
  const from = e.clientX;
  const before = width.value;
  handle.setPointerCapture(e.pointerId);
  dragging.value = true;
  const move = (m: PointerEvent) => (width.value = clamp(before + m.clientX - from));
  const end = () => {
    dragging.value = false;
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}
</script>

<template>
  <div role="separator" aria-orientation="vertical" tabindex="0" :aria-label="label"
    :aria-valuenow="width" :aria-valuemin="min" :aria-valuemax="max"
    class="group absolute -right-1 top-0 z-20 flex h-full w-2 cursor-col-resize touch-none justify-center focus-visible:outline-none"
    @pointerdown.prevent="startDrag" @dblclick="width = start"
    @keydown.left.prevent="width = clamp(width - 16)" @keydown.right.prevent="width = clamp(width + 16)">
    <span class="h-full w-0.5 group-hover:bg-emerald-500 group-focus-visible:bg-emerald-500" :class="dragging ? 'bg-emerald-500' : ''" />
  </div>
</template>
