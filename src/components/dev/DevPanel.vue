<script setup lang="ts">
import { computed, nextTick } from "vue";
import type { HeaderMessage, Profile } from "../../lib/supabase";
import type { ThemeKey } from "../../lib/themes";
import { budgetBlocked, GET_BUDGET_PER_HOUR, netStats, readsThisHour } from "../../lib/netstats";
import { onlineIds } from "../../lib/presence";
import { devPrefs, type Tool } from "./prefs";
import { kb } from "./format";
import ReleasesTool from "./ReleasesTool.vue";
import BroadcastTool from "./BroadcastTool.vue";
import TestTool from "./TestTool.vue";

// Developer-only tools: a status line, a row of tools, and one tool at a time.
defineProps<{ headerMessage: HeaderMessage | null; themeKey: ThemeKey; users: Profile[]; meId: string }>();
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

const VERSION = __APP_VERSION__;
const TOOLS: { key: Tool; label: string }[] = [
  { key: "releases", label: "Releases" },
  { key: "broadcast", label: "Broadcast" },
  { key: "test", label: "Test" },
];

const traffic = computed(() => Object.values(netStats.value).reduce(
  (t, v) => ({ requests: t.requests + v.requests, bytes: t.bytes + v.bytes }), { requests: 0, bytes: 0 }));
// The count itself is a plain list; reading the traffic here recalculates it after each request.
const readsLeft = computed(() => (traffic.value, GET_BUDGET_PER_HOUR - readsThisHour()));

// Left and right arrows move between the tools.
function onTabKey(e: KeyboardEvent) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  const i = TOOLS.findIndex((t) => t.key === devPrefs.tool);
  devPrefs.tool = TOOLS[(i + step + TOOLS.length) % TOOLS.length].key;
  void nextTick(() => document.getElementById(`dev-tab-${devPrefs.tool}`)?.focus());
}
</script>

<template>
  <div class="console flex min-h-0 min-w-0 flex-1 flex-col bg-surface-muted text-xs">
    <!-- Status line -->
    <div class="flex h-control shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-b border-line-soft px-3 font-mono text-2xs text-ink-muted">
      <span class="text-ink">v{{ VERSION }}</span>
      <span>{{ onlineIds.size }} online</span>
      <span>{{ traffic.requests }} requests · {{ kb(traffic.bytes) }}</span>
      <span>{{ readsLeft }} reads left this hour</span>
      <span v-if="budgetBlocked" class="font-semibold text-red-400">{{ budgetBlocked }} reads blocked</span>
    </div>

    <div role="tablist" aria-label="Developer tools" class="flex shrink-0 gap-1 border-b border-line bg-surface px-2" @keydown="onTabKey">
      <button v-for="t in TOOLS" :id="`dev-tab-${t.key}`" :key="t.key" type="button" role="tab"
        :aria-selected="devPrefs.tool === t.key" :tabindex="devPrefs.tool === t.key ? 0 : -1"
        class="border-b-2 px-3 py-2 font-medium"
        :class="devPrefs.tool === t.key ? 'border-emerald-400 text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
        @click="devPrefs.tool = t.key">{{ t.label }}</button>
    </div>

    <!-- v-show: what you have typed in one tool is still there after looking at another. -->
    <div role="tabpanel" :aria-labelledby="`dev-tab-${devPrefs.tool}`" class="flex min-h-0 flex-1 flex-col">
      <ReleasesTool v-show="devPrefs.tool === 'releases'" :users="users" />
      <BroadcastTool v-show="devPrefs.tool === 'broadcast'" :header-message="headerMessage" :theme-key="themeKey"
        @header-saved="emit('headerSaved', $event)" @theme-saved="emit('themeSaved', $event)" />
      <TestTool v-show="devPrefs.tool === 'test'" :users="users" :me-id="meId" />
    </div>
  </div>
</template>
