<script setup lang="ts">
import { computed, ref } from "vue";
import { ChevronDown, ChevronUp } from "lucide-vue-next";
import { clearDevLog, devLog, isFailure, type LogLine } from "../../lib/devlog";
import { devPrefs } from "./prefs";
import { clock, kb } from "./format";

// The activity log docked under the tools, newest first. Drag its top edge to resize it.
type Filter = "all" | "requests" | "errors";
const filter = ref<Filter>("all");
const errorCount = computed(() => devLog.value.filter(isFailure).length);
const lines = computed(() => devLog.value
  .filter((l) => filter.value === "all" || (filter.value === "requests" ? l.kind === "request" : isFailure(l)))
  .reverse());

const tag = (l: LogLine) => (l.kind === "request" ? l.method : l.kind === "error" ? "ERR" : l.kind === "warn" ? "WARN" : "INFO");
const tone = (l: LogLine) => (isFailure(l) ? "text-red-600 dark:text-red-400" : l.kind === "warn" ? "text-amber-700 dark:text-amber-300" : l.kind === "request" ? "text-ink" : "text-ink-muted");
const asText = (l: LogLine) => [clock(l.at), tag(l), l.text, l.status, l.ms === undefined ? "" : `${l.ms} ms`, l.bytes === undefined ? "" : kb(l.bytes)]
  .filter((part) => part !== "" && part !== undefined).join("  ");

const copied = ref("");
async function copy() {
  try {
    await navigator.clipboard.writeText(lines.value.map(asText).join("\n"));
    copied.value = "Copied";
  } catch {
    copied.value = "Could not copy";
  }
  setTimeout(() => (copied.value = ""), 2000);
}

// ---- Height ---------------------------------------------------------------
const MIN = 72;
const MAX = 420;
const clamp = (h: number) => Math.min(MAX, Math.max(MIN, h));
function startDrag(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement;
  const from = e.clientY;
  const height = devPrefs.logHeight;
  handle.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => (devPrefs.logHeight = clamp(height + from - m.clientY));
  const end = () => {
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
  <section aria-label="Activity log" class="flex shrink-0 flex-col border-t border-line bg-surface">
    <div v-if="devPrefs.logOpen" role="separator" aria-orientation="horizontal" aria-label="Resize log" tabindex="0"
      class="-mt-1 h-1.5 shrink-0 cursor-row-resize touch-none hover:bg-emerald-600/40"
      @pointerdown.prevent="startDrag" @keydown.up.prevent="devPrefs.logHeight = clamp(devPrefs.logHeight + 16)"
      @keydown.down.prevent="devPrefs.logHeight = clamp(devPrefs.logHeight - 16)" />
    <div class="flex h-7 shrink-0 items-center gap-1 px-2">
      <h2 class="mr-2 font-semibold">Log</h2>
      <button v-for="f in (['all', 'requests', 'errors'] as const)" :key="f" type="button" :aria-pressed="filter === f"
        class="rounded px-2 py-0.5 capitalize"
        :class="filter === f ? 'bg-emerald-100 text-emerald-700 dark:text-emerald-400' : 'text-ink-muted hover:text-ink'"
        @click="filter = f; devPrefs.logOpen = true">
        {{ f }}<span v-if="f === 'errors' && errorCount" class="ml-1 font-mono text-red-600 dark:text-red-400">{{ errorCount }}</span>
      </button>
      <span role="status" class="ml-auto font-mono text-2xs text-emerald-700 dark:text-emerald-400">{{ copied }}</span>
      <button type="button" class="rounded px-2 py-0.5 text-ink-muted hover:text-ink" @click="copy">Copy</button>
      <button type="button" class="rounded px-2 py-0.5 text-ink-muted hover:text-ink" @click="clearDevLog">Clear</button>
      <button type="button" class="flex items-center gap-1 rounded px-2 py-0.5 text-ink-muted hover:text-ink"
        :aria-expanded="devPrefs.logOpen" @click="devPrefs.logOpen = !devPrefs.logOpen">
        <component :is="devPrefs.logOpen ? ChevronDown : ChevronUp" class="h-3.5 w-3.5" />
        {{ devPrefs.logOpen ? "Hide" : "Show" }}
      </button>
    </div>

    <ul v-if="devPrefs.logOpen" data-log class="max-h-[45vh] overflow-auto border-t border-line-soft bg-surface-muted py-1 font-mono text-2xs"
      :style="{ height: `${devPrefs.logHeight}px` }">
      <li v-for="l in lines" :key="l.id" class="flex gap-3 px-3 hover:bg-surface" :class="tone(l)">
        <span class="shrink-0 tabular-nums text-ink-faint">{{ clock(l.at) }}</span>
        <span class="w-11 shrink-0">{{ tag(l) }}</span>
        <span class="min-w-0 flex-1 truncate" :title="l.text">{{ l.text }}</span>
        <template v-if="l.kind === 'request'">
          <span class="w-8 shrink-0 text-right tabular-nums">{{ l.status || "none" }}</span>
          <span class="w-14 shrink-0 text-right tabular-nums text-ink-muted">{{ l.ms }} ms</span>
          <span class="w-16 shrink-0 text-right tabular-nums text-ink-muted">{{ l.bytes === undefined ? "" : kb(l.bytes) }}</span>
        </template>
      </li>
      <li v-if="!lines.length" class="px-3 text-ink-faint">Nothing to show.</li>
    </ul>
  </section>
</template>
