<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ArrowDown, ArrowUp, ChevronDown, Send } from "lucide-vue-next";
import { supabase, type Profile } from "../../lib/supabase";
import { allOrgs, patchOrg } from "../../lib/outside";
import { byOrg, explain, scope } from "./orgs";
import { devPrefs } from "./prefs";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import SearchBox from "../ui/SearchBox.vue";
import { clock, shortDate } from "./format";

// Who runs which build, and the button that tells open apps to look for a new release.
// `users` are those of the picked organization, or everyone.
const props = defineProps<{ users: Profile[]; online: Set<string>; myOrg: string | null }>();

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
  online: (a, b) => Number(props.online.has(b.id)) - Number(props.online.has(a.id)),
};
const rows = computed(() => {
  const q = query.value.trim().toLowerCase();
  const { key, desc } = sort.value;
  return props.users
    .filter((u) => filter.value === "all" || (u.app_version === CURRENT) === (filter.value === "current"))
    .filter((u) => !q || `${u.full_name} ${u.department}`.toLowerCase().includes(q))
    .sort((a, b) => compare[key](a, b) * (desc ? -1 : 1) || compare.name(a, b));
});

// All organizations: a heading for each, which folds. A search looks inside folded ones too.
const grouped = computed(() => !scope.value && allOrgs.value.length > 0);
const sections = computed(() => {
  if (!grouped.value) return [{ id: "", name: "", summary: "", open: true, rows: rows.value }];
  const all = new Map(byOrg(props.users, (u) => u.org_id, props.myOrg).map((g) => [g.id, g.items]));
  return byOrg(rows.value, (u) => u.org_id, props.myOrg).map((g) => {
    const people = all.get(g.id) ?? [];
    const outdated = people.filter((u) => u.app_version !== CURRENT).length;
    const on = people.filter((u) => props.online.has(u.id)).length;
    const open = !!query.value.trim() || !devPrefs.folded.includes(g.id);
    return { id: g.id, name: g.name, summary: `${people.length} · ${outdated} outdated · ${on} online`, open, rows: open ? g.items : [] };
  });
});
function fold(id: string) {
  devPrefs.folded = devPrefs.folded.includes(id) ? devPrefs.folded.filter((f) => f !== id) : [...devPrefs.folded, id];
}

function sortBy(key: SortKey) {
  sort.value = { key, desc: sort.value.key === key && !sort.value.desc };
}

// Writes a new timestamp to app_update, which every open app follows, or to the picked organization, which
// only its apps follow. Either way they check for a release.
const confirming = ref(false);
const pushing = ref(false);
const result = ref<{ text: string; failed: boolean } | null>(null);

watch(() => scope.value?.id, () => { result.value = null; confirming.value = false; });

async function push() {
  const to = scope.value;
  confirming.value = false;
  pushing.value = true;
  result.value = null;
  const at = new Date().toISOString();
  const { error } = to
    ? await supabase.from("organizations").update({ pushed_at: at }).eq("id", to.id)
    : await supabase.from("app_update").update({ pushed_at: at }).eq("id", 1);
  pushing.value = false;
  if (to && !error) patchOrg(to.id, { pushed_at: at });
  result.value = error
    ? { text: `Push failed: ${explain(error)}`, failed: true }
    : { text: `Pushed to open apps${to ? ` in ${to.name}` : ""} at ${clock(new Date())}`, failed: false };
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
        <tbody v-for="s in sections" :key="s.id" :data-org-group="grouped ? s.name : undefined">
          <tr v-if="grouped" class="border-b border-line-soft bg-surface-muted">
            <th :colspan="columns.length" scope="rowgroup" class="p-0 font-normal">
              <button type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100" :aria-expanded="s.open" @click="fold(s.id)">
                <ChevronDown class="h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform" :class="s.open ? '' : '-rotate-90'" aria-hidden="true" />
                <span class="truncate font-semibold">{{ s.name }}</span>
                <span class="shrink-0 tabular-nums text-ink-muted">{{ s.summary }}</span>
              </button>
            </th>
          </tr>
          <tr v-for="u in s.rows" :key="u.id" class="border-b border-line-soft hover:bg-surface">
            <td class="w-full max-w-0 truncate py-1.5 pr-3" :class="grouped ? 'pl-8' : 'pl-3'" :title="`${u.full_name} · ${u.department}`">{{ u.full_name }}</td>
            <td class="whitespace-nowrap px-3 py-1.5 font-mono" :class="u.app_version === CURRENT ? 'text-emerald-700 dark:text-slate-800' : 'text-amber-700 dark:text-amber-300'">
              {{ u.app_version ?? "never" }}
            </td>
            <td class="whitespace-nowrap px-3 py-1.5 font-mono text-ink-muted">{{ u.app_version_at ? shortDate(u.app_version_at) : "—" }}</td>
            <td class="whitespace-nowrap px-3 py-1.5" :class="online.has(u.id) ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-faint'">
              {{ online.has(u.id) ? "● online" : "○ offline" }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length" class="px-3 py-3 text-ink-muted">No accounts match.</p>
    </div>

    <AppDialog :open="confirming" :title="scope ? `Push update to ${scope.name}?` : 'Push update to everyone?'" size="sm" @close="confirming = false">
      <p class="text-xs text-slate-600">{{ scope ? `Open apps in ${scope.name} look` : "Every open app looks" }} for a new release right away, so publish it first. Old MSI copies ask their user to click, and need an administrator password once to move to the new installer.</p>
      <p v-if="scope" class="mt-2 text-xs text-slate-600">Apps older than 0.1.21 only hear a push sent to everyone.</p>
      <template #footer>
        <AppButton variant="ghost" size="sm" @click="confirming = false">Cancel</AppButton>
        <AppButton size="sm" @click="push">Push</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
