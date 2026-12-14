<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { supabase, roleLabel, type Profile } from "../../lib/supabase";
import { cacheEntries, clearCache } from "../../lib/cache";
import { checkForUpdates, updateActivity, updateNotice, updateWaiting } from "../../lib/updater";
import { refreshAll, refreshing, refreshState } from "../../lib/refresh";
import { forgetWindowSizes } from "../../lib/windowSize";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import { kb, shortDate } from "./format";
import type { Live } from "./live";

// This computer's copy of the app. `live` changes every second, which also keeps the sizes current.
const props = defineProps<{ users: Profile[]; meId: string; live: Live }>();

const desktop = "__TAURI_INTERNALS__" in window;
const me = computed(() => props.users.find((u) => u.id === props.meId));
const webview = navigator.userAgent.match(/(?:Edg|Chrome|Version)\/[\d.]+/)?.[0] ?? "unknown";
const sessionUntil = ref("…");
onMounted(async () => {
  const { data } = await supabase.auth.getSession();
  const at = data.session?.expires_at;
  sessionUntil.value = at ? shortDate(new Date(at * 1000).toISOString()) : "not signed in";
});

const facts = computed(() => {
  void props.live;
  return [
    ["Version", __APP_VERSION__],
    ["Built", shortDate(__BUILD_TIME__)],
    ["Running in", desktop ? "desktop app" : "browser"],
    ["WebView", webview],
    ["Window", `${window.innerWidth} × ${window.innerHeight} at ${window.devicePixelRatio}×`],
    ["Signed in as", me.value ? `${me.value.full_name} (${roleLabel(me.value.role)})` : props.meId],
    ["Session renews", sessionUntil.value],
    ["Server", new URL(import.meta.env.VITE_SUPABASE_URL).host],
  ];
});

const saved = computed(() => (void props.live, cacheEntries()));
const savedTotal = computed(() => saved.value.reduce((total, e) => total + e.bytes, 0));

// ---- Actions --------------------------------------------------------------
const note = ref<{ text: string; failed: boolean } | null>(null);
const say = (text: string, failed = false) => (note.value = { text, failed });

async function checkUpdate() {
  if (!desktop) return say("Updates are only checked in the desktop app.", true);
  say("Checking…");
  const status = await checkForUpdates();
  if (status === "up-to-date") say("Up to date");
  else if (status === "ready") say(updateWaiting.value ? "New release downloaded. See the message in the top bar." : "Installing the new release");
  else say(updateNotice.value?.text ?? "The check failed", true);
}
async function refresh() {
  say("Refreshing…");
  await refreshAll();
  say(refreshState.value === "error" ? "Refresh failed" : "Refreshed", refreshState.value === "error");
}
function resetSizes() {
  forgetWindowSizes();
  say("Window sizes reset. They apply the next time the app starts.");
}
const confirming = ref(false);
function clearSaved() {
  clearCache();
  location.reload();
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto">
    <div class="flex flex-wrap items-center gap-2 border-b border-line-soft px-3 py-2">
      <AppButton size="sm" :loading="!!updateActivity" @click="checkUpdate">Check for update</AppButton>
      <AppButton size="sm" variant="secondary" :loading="refreshing" @click="refresh">Refresh everything</AppButton>
      <AppButton size="sm" variant="secondary" @click="resetSizes">Reset window sizes</AppButton>
      <AppButton size="sm" variant="secondary" @click="confirming = true">Clear saved data…</AppButton>
    </div>
    <p v-if="note" role="status" class="border-b border-line-soft px-3 py-2 font-mono text-xs" :class="note.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">
      {{ updateActivity ?? note.text }}
    </p>

    <div class="grid grid-cols-2 border-b border-line-soft">
      <section class="min-w-0 border-r border-line-soft">
        <h2 class="border-b border-line-soft px-3 py-2 font-semibold">This computer</h2>
        <dl class="dev-pairs">
          <template v-for="[name, value] in facts" :key="name">
            <dt>{{ name }}</dt>
            <dd class="truncate font-mono" :title="value">{{ value }}</dd>
          </template>
        </dl>
      </section>
      <section class="min-w-0">
        <h2 class="flex justify-between border-b border-line-soft px-3 py-2 font-semibold">
          Saved data <span class="font-mono text-2xs font-normal text-ink-muted">{{ kb(savedTotal) }}</span>
        </h2>
        <table v-if="saved.length" class="w-full text-left font-mono text-xs">
          <tbody>
            <tr v-for="e in saved" :key="e.name" class="border-b border-line-soft last:border-0">
              <td class="w-full max-w-0 truncate px-3 py-1" :title="e.name">{{ e.name }}</td>
              <td class="whitespace-nowrap px-2 py-1 text-ink-muted">{{ e.fetchedAt ? shortDate(new Date(e.fetchedAt).toISOString()) : "" }}</td>
              <td class="whitespace-nowrap px-3 py-1 text-right tabular-nums">{{ kb(e.bytes) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="px-3 py-2 text-ink-muted">Nothing saved.</p>
      </section>
    </div>

    <AppDialog :open="confirming" title="Clear saved data?" size="sm" @close="confirming = false">
      <p class="text-xs text-slate-600">The app restarts and downloads everything again. You stay signed in.</p>
      <template #footer>
        <AppButton variant="ghost" size="sm" @click="confirming = false">Cancel</AppButton>
        <AppButton size="sm" variant="danger" @click="clearSaved">Clear and restart</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
