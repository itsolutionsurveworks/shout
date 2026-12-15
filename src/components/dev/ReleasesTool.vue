<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowDown, ArrowUp, Send } from "lucide-vue-next";
import { supabase, type Profile } from "../../lib/supabase";
import { onlineIds } from "../../lib/presence";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import SearchBox from "../ui/SearchBox.vue";
import { clock, shortDate } from "./format";

// Who runs which build, and the button that tells open apps to look for a new release.
const props = defineProps<{ users: Profile[] }>();

// An account is up to date when its last reported version matches this build.
const CURRENT = __APP_VERSION__;
type Filter = "all" | "outdated" | "current";
type SortKey = "name" | "version" | "reported" | "online";

const query = ref("");
const filter = ref<Filter>("all");
const sort = ref<{ key: SortKey; desc: boolean }>({ key: "version", desc: false });

const outdatedCount = computed(() => props.users.filter((u) => u.app_version !== CURRENT).length);
const filters = computed(() => [
  { key: "all" as const, label: "All", count: props.users.length },
  { key: "outdated" as const, label: "Outdated", count: outdatedCount.value },
  { key: "current" as const, label: "Current", count: props.users.length - outdatedCount.value },
]);
const columns: { key: SortKey; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "version", label: "Version" },
  { key: "reported", label: "Last reported" },
  { key: "online", label: "Online" },
];

const compare: Record<SortKey, (a: Profile, b: Profile) => number> = {
  name: (a, b) => a.full_name.localeCompare(b.full_name),
  version: (a, b) => (a.app_version ?? "").localeCompare(b.app_version ?? "", undefined, { numeric: true }),
  reported: (a, b) => (a.app_version_at ?? "").localeCompare(b.app_version_at ?? ""),
  online: (a, b) => Number(onlineIds.value.has(b.id)) - Number(onlineIds.value.has(a.id)),
};
const rows = computed(() => {
  const q = query.value.trim().toLowerCase();
  const { key, desc } = sort.value;
  return props.users
    .filter((u) => filter.value === "all" || (u.app_version === CURRENT) === (filter.value === "current"))
    .filter((u) => !q || `${u.full_name} ${u.department}`.toLowerCase().includes(q))
    .sort((a, b) => compare[key](a, b) * (desc ? -1 : 1) || compare.name(a, b));
});
function sortBy(key: SortKey) {
  sort.value = { key, desc: sort.value.key === key && !sort.value.desc };
}

// Writes a new timestamp to app_update. Every open app is subscribed and checks for a release.
const confirming = ref(false);
const pushing = ref(false);
const result = ref<{ text: string; failed: boolean } | null>(null);

async function push() {
  confirming.value = false;
  pushing.value = true;
  result.value = null;
  const { error } = await supabase.from("app_update").update({ pushed_at: new Date().toISOString() }).eq("id", 1);
  pushing.value = false;
  result.value = error
    ? { text: `Push failed: ${error.message}`, failed: true }
    : { text: `Pushed to open apps at ${clock(new Date())}`, failed: false };
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex shrink-0 items-center gap-2 p-2">
      <SearchBox v-model="query" placeholder="Search people" class="w-[271px]" />
      <div role="group" aria-label="Filter by version" class="flex gap-1">
        <button v-for="f in filters" :key="f.key" type="button" :aria-pressed="filter === f.key"
          class="rounded-full px-2.5 py-1 tabular-nums"
          :class="filter === f.key ? 'bg-emerald-100 text-emerald-700 dark:text-emerald-400' : 'text-ink-muted hover:bg-surface hover:text-ink'"
          @click="filter = f.key">{{ f.label }} {{ f.count }}</button>
      </div>
      <AppButton size="sm" class="ml-auto shrink-0" :loading="pushing" @click="confirming = true">
        <Send v-if="!pushing" class="h-3.5 w-3.5" /> Push update
      </AppButton>
    </div>
    <p v-if="result" role="status" class="shrink-0 px-3 pb-2 font-mono text-xs"
      :class="result.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ result.text }}</p>

    <div class="min-h-0 flex-1 overflow-auto border-t border-line-soft">
      <table class="w-full text-left">
        <thead class="sticky top-0 bg-surface text-xs uppercase tracking-wide text-ink-muted">
          <tr>
            <th v-for="c in columns" :key="c.key" scope="col" class="whitespace-nowrap px-3 py-1.5 font-medium"
              :aria-sort="sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined">
              <button type="button" class="flex items-center gap-1 uppercase tracking-wide hover:text-ink" @click="sortBy(c.key)">
                {{ c.label }}
                <component :is="sort.desc ? ArrowDown : ArrowUp" v-if="sort.key === c.key" class="h-3 w-3" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in rows" :key="u.id" class="border-b border-line-soft hover:bg-surface">
            <td class="w-full max-w-0 truncate px-3 py-1.5" :title="`${u.full_name} · ${u.department}`">{{ u.full_name }}</td>
            <td class="whitespace-nowrap px-3 py-1.5 font-mono" :class="u.app_version === CURRENT ? 'text-emerald-700 dark:text-slate-800' : 'text-amber-700 dark:text-amber-300'">
              {{ u.app_version ?? "never" }}
            </td>
            <td class="whitespace-nowrap px-3 py-1.5 font-mono text-ink-muted">{{ u.app_version_at ? shortDate(u.app_version_at) : "—" }}</td>
            <td class="whitespace-nowrap px-3 py-1.5" :class="onlineIds.has(u.id) ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-faint'">
              {{ onlineIds.has(u.id) ? "● online" : "○ offline" }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length" class="px-3 py-3 text-ink-muted">No accounts match.</p>
    </div>

    <AppDialog :open="confirming" title="Push update?" size="sm" @close="confirming = false">
      <p class="text-xs text-slate-600">Every open app looks for a new release right away, so publish it first. Old MSI copies ask their user to click, and need an administrator password once to move to the new installer.</p>
      <template #footer>
        <AppButton variant="ghost" size="sm" @click="confirming = false">Cancel</AppButton>
        <AppButton size="sm" @click="push">Push</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
