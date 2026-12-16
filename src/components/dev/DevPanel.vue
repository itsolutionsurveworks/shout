<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, onUnmounted, watch } from "vue";
import type { HeaderMessage, Profile } from "../../lib/supabase";
import { allOrgs, everyone, watchEveryone } from "../../lib/outside";
import type { ThemeKey } from "../../lib/themes";
import { budgetBlocked, netStats } from "../../lib/netstats";
import { elsewhereIds, onlineIds, watchPresence } from "../../lib/presence";
import AppSelect from "../ui/AppSelect.vue";
import { inScope, scope } from "./orgs";
import { devPrefs, type Tool } from "./prefs";
import { kb } from "./format";
import { useLive } from "./live";
import ReleasesTool from "./ReleasesTool.vue";
import RequestsTool from "./RequestsTool.vue";
import BroadcastTool from "./BroadcastTool.vue";
import TestTool from "./TestTool.vue";
import ConnectionTool from "./ConnectionTool.vue";
import DeviceTool from "./DeviceTool.vue";
import LogDock from "./LogDock.vue";

// Developer-only tools: a status line, a row of tools, one tool at a time, and a log docked below.
const props = defineProps<{ headerMessage: HeaderMessage | null; themeKey: ThemeKey; users: Profile[]; meId: string }>();
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

// These tools cover every organization; `users` is only this one, and stands in until the rest is read.
const people = computed(() => (everyone.value.length ? everyone.value : props.users));
const myOrg = computed(() => people.value.find((u) => u.id === props.meId)?.org_id ?? null);
const scoped = computed(() => people.value.filter(inScope));

// Who is online everywhere, listened to only while these tools are on screen.
const online = computed(() => new Set([...onlineIds.value, ...elsewhereIds.value]));
const onlineCount = computed(() => (scope.value ? scoped.value.filter((u) => online.value.has(u.id)).length : online.value.size));
let shown = false;
const listenEverywhere = (on: boolean) => {
  shown = on;
  watchPresence(on ? allOrgs.value : [], myOrg.value);
};
watch([allOrgs, myOrg], () => { if (shown) listenEverywhere(true); });
onMounted(() => listenEverywhere(true));
onActivated(() => listenEverywhere(true));
onDeactivated(() => listenEverywhere(false));
onBeforeUnmount(() => listenEverywhere(false));
// The people and organizations themselves are followed for as long as the tools exist.
const offEveryone = watchEveryone();
onUnmounted(offEveryone);

const orgOptions = computed(() => [{ value: "", label: "All organizations" }, ...allOrgs.value.map((o) => ({ value: o.id, label: o.name }))]);
const picked = computed({ get: () => scope.value?.id ?? "", set: (id: string) => { devPrefs.org = id; } });

const VERSION = __APP_VERSION__;
const TOOLS: { key: Tool; label: string }[] = [
  { key: "releases", label: "Releases" },
  { key: "broadcast", label: "Broadcast" },
  { key: "requests", label: "Requests" },
  { key: "test", label: "Test" },
  { key: "connection", label: "Connection" },
  { key: "device", label: "Device" },
];
const live = useLive();

const traffic = computed(() => Object.values(netStats.value).reduce(
  (t, v) => ({ requests: t.requests + v.requests, bytes: t.bytes + v.bytes }), { requests: 0, bytes: 0 }));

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
  <div class="console flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-xs text-ink">
    <!-- Status line -->
    <!-- Each item opens the tool that explains it. -->
    <div class="flex h-control shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-b border-line-soft px-3 font-mono text-xs text-ink-muted">
      <button type="button" class="text-ink hover:underline" @click="devPrefs.tool = 'device'">v{{ VERSION }}</button>
      <button type="button" class="hover:text-ink" :class="live.socket === 'open' ? 'text-emerald-700 dark:text-slate-800' : 'text-amber-700 dark:text-amber-300'"
        @click="devPrefs.tool = 'connection'">● {{ live.socket === "open" ? "live" : "not connected" }}</button>
      <button type="button" class="hover:text-ink" @click="devPrefs.tool = 'connection'">{{ onlineCount }} online</button>
      <button type="button" class="hover:text-ink" @click="devPrefs.tool = 'connection'">{{ traffic.requests }} requests · {{ kb(traffic.bytes) }}</button>
      <button type="button" class="hover:text-ink" @click="devPrefs.tool = 'connection'">{{ live.readsLeft }} reads left</button>
      <button v-if="live.pauseSeconds" type="button" class="font-semibold text-red-600 dark:text-red-400" @click="devPrefs.tool = 'connection'">paused {{ live.pauseSeconds }} s</button>
      <button v-if="budgetBlocked" type="button" class="font-semibold text-red-600 dark:text-red-400" @click="devPrefs.tool = 'connection'">{{ budgetBlocked }} reads blocked</button>
    </div>

    <div class="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-2">
      <div role="tablist" aria-label="Developer tools" class="flex shrink-0 gap-1" @keydown="onTabKey">
        <button v-for="t in TOOLS" :id="`dev-tab-${t.key}`" :key="t.key" type="button" role="tab"
          :aria-selected="devPrefs.tool === t.key" :tabindex="devPrefs.tool === t.key ? 0 : -1"
          class="border-b-2 px-3 py-2 font-medium"
          :class="devPrefs.tool === t.key ? 'border-emerald-600 text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
          @click="devPrefs.tool = t.key">{{ t.label }}</button>
      </div>
      <!-- This computer's own facts are about no organization. -->
      <AppSelect v-if="allOrgs.length && devPrefs.tool !== 'device'" v-model="picked" :options="orgOptions" label="Organization" class="my-0.5 ml-auto max-w-[220px]" />
    </div>

    <!-- v-show: what you have typed in one tool is still there after looking at another. -->
    <div role="tabpanel" :aria-labelledby="`dev-tab-${devPrefs.tool}`" class="flex min-h-0 flex-1 flex-col">
      <ReleasesTool v-show="devPrefs.tool === 'releases'" :users="scoped" :online="online" :my-org="myOrg" />
      <!-- Keyed: each organization has its own form. -->
      <BroadcastTool v-show="devPrefs.tool === 'broadcast'" :key="scope?.id ?? 'all'" :org="scope" :header-message="headerMessage" :theme-key="themeKey"
        @header-saved="emit('headerSaved', $event)" @theme-saved="emit('themeSaved', $event)" />
      <TestTool v-show="devPrefs.tool === 'test'" :users="scoped" :me-id="meId" :my-org="myOrg" />
      <KeepAlive>
        <RequestsTool v-if="devPrefs.tool === 'requests'" :users="people" />
        <ConnectionTool v-else-if="devPrefs.tool === 'connection'" :users="scoped" :online="online" :my-org="myOrg" :live="live" />
        <DeviceTool v-else-if="devPrefs.tool === 'device'" :users="people" :me-id="meId" :live="live" />
      </KeepAlive>
    </div>

    <LogDock />
  </div>
</template>
