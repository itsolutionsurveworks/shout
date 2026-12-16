<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref } from "vue";
import { Building2, ChevronLeft, History, Plus, ScrollText, SearchX } from "lucide-vue-next";
import AppButton from "../components/ui/AppButton.vue";
import AppDialog from "../components/ui/AppDialog.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import LoadingRows from "../components/ui/LoadingRows.vue";
import PageToolbar from "../components/ui/PageToolbar.vue";
import SeatBar from "../components/ui/SeatBar.vue";
import ScrollHint from "../components/ScrollHint.vue";
import GroupsPanel from "../components/GroupsPanel.vue";
import AuditChats from "../components/audit/AuditChats.vue";
import type { LogRow } from "../components/audit/conversations";
import OrgTile from "../components/orgs/OrgTile.vue";
import OrgSettings from "../components/orgs/OrgSettings.vue";
import NewOrgDialog from "../components/orgs/NewOrgDialog.vue";
import MembersView from "./MembersView.vue";
import { devAdmin, orgState, type OrgList, type OrgRow } from "../lib/devAdmin";
import { supabase, type Profile } from "../lib/supabase";
import { shortDate } from "../lib/thread";
import { onRefresh } from "../lib/refresh";
import type { DirGroup } from "../lib/directory";
import { addMember, removeGroup, removeMember, removePerson, removePersonFromGroups, upsertGroup, upsertPerson } from "../lib/directoryMerge";
import { resource } from "../lib/resource";
import { live } from "../lib/live";
import { MINUTES } from "../lib/cache";
import AppSelect from "../components/ui/AppSelect.vue";

// The developer's view of every organization. Changes go through the dev-admin and manage-members
// functions, which check who is asking and record what was done (supabase/functions/dev-admin).
defineProps<{ meId: string }>();

// What was read stays in memory, so coming back shows it at once; it is kept current by the live changes below.
const list = resource<OrgList>("dev:list", async () => {
  const { data, error } = await devAdmin<OrgList>({ action: "list" });
  if (!data) throw new Error(error ?? "Could not read the organizations.");
  return data;
}, { ttl: 5 * MINUTES });
const all = computed(() => list.data.value ?? { orgs: [], plans: [], unassigned: [] });
const loading = list.loading;
const load = () => list.refresh();
void list.ensure();
const problem = ref("");
const note = ref("");

const query = ref("");
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return all.value.orgs.filter((o) => !q || o.name.toLowerCase().includes(q) || (o.creator?.full_name ?? "").toLowerCase().includes(q));
});
const planName = (key: string) => all.value.plans.find((p) => p.key === key)?.name ?? key;
const seatText = (o: OrgRow) => (o.seat_limit === null ? `${o.seats_used}` : `${o.seats_used} of ${o.seat_limit}`);

// ---------- One organization ----------
const openId = ref<string | null>(null);
const current = computed(() => all.value.orgs.find((o) => o.id === openId.value) ?? null);
const others = computed(() => all.value.orgs.filter((o) => o.id !== openId.value).map((o) => ({ id: o.id, name: o.name })));
const tab = ref<"people" | "groups" | "messages" | "settings">("people");
interface OrgPeople { people: Profile[]; groups: DirGroup[] }
const held = new Set<string>(); // the organizations whose people have been read
function orgData(id: string) {
  held.add(id);
  return resource<OrgPeople>(`dev:org:${id}`, async () => {
    const [p, g] = await Promise.all([
      supabase.from("profiles").select("*").eq("org_id", id).order("full_name"),
      supabase.from("groups").select("id, name, avatar_url, created_by, group_members(user_id)").eq("org_id", id).order("name"),
    ]);
    if (p.error || g.error) throw new Error((p.error ?? g.error)!.message);
    return {
      people: (p.data ?? []) as Profile[],
      groups: (g.data ?? []).map((x: any): DirGroup => ({ ...x, members: x.group_members.map((m: { user_id: string }) => m.user_id) })),
    };
  }, { ttl: 5 * MINUTES });
}
const opened = computed(() => (openId.value ? orgData(openId.value) : null));
const people = computed(() => opened.value?.data.value?.people ?? []);
const groups = computed(() => opened.value?.data.value?.groups ?? []);
const peopleLoading = computed(() => opened.value?.loading.value ?? false);
const trouble = computed(() => problem.value || list.error.value || opened.value?.error.value || "");

// Messages are read only when asked, because reading is recorded. What was read stays until the app closes.
const logsOf = ref<Record<string, { rows: LogRow[]; more: boolean; at: number }>>({});
const log = computed(() => (openId.value ? logsOf.value[openId.value] : undefined));
const rows = computed(() => log.value?.rows ?? null);
const reading = ref(false);
const readAt = computed(() => (log.value ? new Date(log.value.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""));

function open(o: OrgRow) {
  openId.value = o.id;
  tab.value = "people";
  note.value = problem.value = "";
  void orgData(o.id).ensure();
}
function back() {
  openId.value = null;
  note.value = problem.value = "";
}
const changed = async () => { await Promise.all([opened.value?.refresh(), load()]); };
const seatsUsed = computed(() => people.value.filter((u) => u.role !== "developer").length);
const external = computed(() => ({
  id: current.value!.id, name: current.value!.name, seats: current.value!.seat_limit,
  blocked: current.value!.suspended_at ? "This organization is suspended." : current.value!.status === "canceled" ? "This organization's plan is canceled." : "",
}));

async function readMessages(older = false) {
  const id = openId.value;
  if (!id || reading.value) return;
  reading.value = true;
  const have = older ? logsOf.value[id] : undefined;
  const before = have?.rows[have.rows.length - 1]?.created_at;
  const { data, error } = await devAdmin<{ rows: LogRow[]; more: boolean }>({ action: "read_log", org_id: id, before });
  reading.value = false;
  if (error || !data) { problem.value = error ?? "Could not read the messages."; return; }
  logsOf.value[id] = { rows: [...(have?.rows ?? []), ...data.rows], more: data.more, at: have?.at ?? Date.now() };
}

// Someone from outside the organization (support) is in its messages but not among its people: their
// name comes with the message.
const inLog = computed(() => {
  const known = new Map(people.value.map((u) => [u.id, u]));
  for (const r of rows.value ?? []) {
    for (const [id, who] of [[r.sender_id, r.sender], [r.recipient_id, r.recipient]] as const) {
      if (who && !known.has(id)) known.set(id, { id, full_name: who.full_name } as Profile);
    }
  }
  return [...known.values()];
});

// ---------- Groups ----------
// The same panel as for my own organization (components/GroupsPanel). Every change is written, then read back.
const members = computed(() => people.value.filter((u) => u.role !== "developer"));
async function wrote(error: { message: string } | null) {
  problem.value = error?.message ?? "";
  await opened.value?.refresh();
}
async function addGroup(name: string) {
  const { data, error } = await supabase.from("groups").insert({ name, org_id: openId.value }).select("id").single();
  await wrote(error);
  return (data as { id: string } | null)?.id;
}
async function setMembers(group_id: string, userIds: string[], add: boolean) {
  if (!userIds.length) return;
  const from = supabase.from("group_members");
  const { error } = add ? await from.insert(userIds.map((user_id) => ({ group_id, user_id })))
    : await from.delete().eq("group_id", group_id).in("user_id", userIds);
  await wrote(error);
}
async function renameGroup(g: DirGroup, name: string) {
  await wrote((await supabase.from("groups").update({ name }).eq("id", g.id)).error);
}

// ---------- Settings (components/orgs/OrgSettings.vue) ----------
async function deleted(name: string) {
  openId.value = null;
  await load();
  note.value = `${name} was deleted.`;
}
const adding = ref(false); // the New organization dialog is open

// ---------- People in no organization ----------
const placing = ref<Record<string, string>>({});
async function place(userId: string) {
  const { error } = await devAdmin({ action: "move", user_id: userId, org_id: placing.value[userId] });
  problem.value = error ?? "";
  if (!error) await load();
}

// ---------- The record ----------
interface Action { id: number; action: string; org_name: string | null; target: string | null; at: string }
const actions = resource<Action[]>("dev:actions", async () => {
  const { data, error } = await supabase.from("dev_actions").select("id, action, org_name, target, at").order("at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as Action[];
}, { ttl: MINUTES });
const record = actions.data;
const showRecord = ref(false);
function openRecord() {
  showRecord.value = true;
  void actions.refresh(); // what was read before shows meanwhile
}
const when = (iso: string) => `${shortDate(new Date(iso))}, ${new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;

// ---------- Live ----------
// New sign-ups, people and groups show as they happen. Held data takes the pushed row; the list carries
// counts worked out by the server, so it is read again, at most once every few seconds.
const LIST_GAP_MS = 5_000;
let listTimer: ReturnType<typeof setTimeout> | undefined;
function listSoon() {
  listTimer ??= setTimeout(() => { listTimer = undefined; void list.refresh(); }, LIST_GAP_MS);
}
function patch(change: (now: OrgPeople, id: string) => OrgPeople) {
  for (const id of held) {
    const r = orgData(id);
    if (r.data.value) r.set(change(r.data.value, id));
  }
}
const offLive = live("dev-watch", (ch) => ch
  .on("postgres_changes", { event: "*", schema: "public", table: "organizations" }, listSoon)
  .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => {
    listSoon();
    const row = p.new as Profile, gone = (p.old as { id?: string }).id;
    patch((now, id) => {
      if (p.eventType === "DELETE") return gone ? { people: removePerson(now.people, gone), groups: removePersonFromGroups(now.groups, gone) } : now;
      return { ...now, people: row.org_id === id ? upsertPerson(now.people, row) : removePerson(now.people, row.id) };
    });
  })
  .on("postgres_changes", { event: "*", schema: "public", table: "groups" }, (p) => {
    const row = p.new as DirGroup & { org_id?: string }, gone = (p.old as { id?: string }).id;
    patch((now, id) => {
      if (p.eventType === "DELETE") return gone ? { ...now, groups: removeGroup(now.groups, gone) } : now;
      return row.org_id === id ? { ...now, groups: upsertGroup(now.groups, row) } : now;
    });
  })
  .on("postgres_changes", { event: "*", schema: "public", table: "group_members" }, (p) => {
    const m = (p.eventType === "DELETE" ? p.old : p.new) as { group_id?: string; user_id?: string };
    const { group_id, user_id } = m;
    if (!group_id || !user_id) return;
    patch((now) => ({ ...now, groups: p.eventType === "DELETE" ? removeMember(now.groups, group_id, user_id) : addMember(now.groups, group_id, user_id) }));
  }),
(again) => { if (again) void changed(); });

let offRefresh: (() => void) | null = null;
onActivated(() => {
  offRefresh = onRefresh(changed);
  void list.ensure();
  void opened.value?.ensure();
});
onDeactivated(() => offRefresh?.());
onUnmounted(() => {
  offRefresh?.();
  offLive();
  clearTimeout(listTimer);
});

const TABS = [["people", "People"], ["groups", "Groups"], ["messages", "Messages"], ["settings", "Settings"]] as const;
const state = (o: OrgRow) => (orgState(o).bad ? "bg-red-50 text-red-600 dark:text-red-400" : "bg-slate-100 text-slate-600");
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-organizations>
    <p v-if="trouble" role="alert" class="shrink-0 bg-red-50 px-3 py-2 text-sm text-red-600 dark:text-red-400">{{ trouble }}</p>
    <p v-if="note" role="status" class="shrink-0 bg-surface-muted px-3 py-2 text-sm text-ink-muted">{{ note }}</p>

    <!-- ===== Every organization ===== -->
    <!-- Hidden, not removed, while one is open: its search and scroll position are still there on Back. -->
    <div v-show="!current" class="flex min-h-0 flex-1 flex-col">
      <PageToolbar v-model="query" placeholder="Search organizations">
        <template #end>
          <span class="text-xs tabular-nums text-ink-muted">{{ all.orgs.length }} {{ all.orgs.length === 1 ? "organization" : "organizations" }}</span>
          <AppButton variant="secondary" size="sm" @click="openRecord"><History class="h-3.5 w-3.5" /> Activity</AppButton>
          <AppButton size="sm" :disabled="!all.plans.length" @click="adding = true"><Plus class="h-3.5 w-3.5" /> New organization</AppButton>
        </template>
      </PageToolbar>
      <ScrollHint>
        <table v-if="shown.length" class="w-full table-fixed text-sm">
          <thead class="sticky top-0 z-10 bg-surface">
            <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
              <th class="w-[34%] px-3 py-2 font-medium">Organization</th>
              <th class="w-[30%] px-2 py-2 font-medium">Creator</th>
              <th class="w-[18%] px-2 py-2 font-medium">Seats used</th>
              <th class="w-[18%] px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in shown" :key="o.id" class="border-b border-line-soft last:border-0 hover:bg-surface-muted">
              <td class="px-3 py-2">
                <button type="button" class="group flex w-full items-center gap-2.5 text-left" @click="open(o)">
                  <OrgTile :name="o.name" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium text-slate-900 group-hover:underline">{{ o.name }}</span>
                    <span class="block truncate text-xs text-ink-muted">{{ planName(o.plan_key) }} plan<template v-if="o.has_developer"> · yours</template></span>
                  </span>
                </button>
              </td>
              <td class="truncate px-2 py-2" :class="o.creator ? '' : 'text-red-600 dark:text-red-400'">{{ o.creator?.full_name ?? "No creator yet" }}</td>
              <td class="px-2 py-2">
                <span class="flex items-center gap-2"><span class="tabular-nums">{{ seatText(o) }}</span><SeatBar :used="o.seats_used" :total="o.seat_limit" /></span>
              </td>
              <td class="px-3 py-2"><span class="rounded-full px-2 py-0.5 text-xs font-medium capitalize" :class="state(o)">{{ orgState(o).label }}</span></td>
            </tr>
          </tbody>
        </table>
        <LoadingRows v-else-if="loading" />
        <EmptyState v-else-if="query.trim()" :icon="SearchX" large title="No organizations match" />
        <EmptyState v-else :icon="Building2" large title="No organizations to show" />

        <section v-if="all.unassigned.length" class="border-t border-line p-3">
          <h3 class="text-sm font-semibold">Not in any organization</h3>
          <div v-for="u in all.unassigned" :key="u.id" class="mt-2 flex items-center gap-2 text-sm">
            <span class="min-w-0 flex-1 truncate">{{ u.full_name }} <span class="text-xs text-ink-muted">{{ u.username }}</span></span>
            <AppSelect v-model="placing[u.id]" :options="all.orgs.map((o) => ({ value: o.id, label: o.name }))" :label="`Organization for ${u.full_name}`" placeholder="Choose an organization" class="w-56" />
            <AppButton variant="secondary" size="sm" :disabled="!placing[u.id]" @click="place(u.id)">Move</AppButton>
          </div>
        </section>
      </ScrollHint>
    </div>

    <!-- ===== One organization ===== -->
    <template v-if="current">
      <div class="shrink-0 border-b border-line">
        <div class="flex items-center gap-2.5 px-2 pt-2">
          <button type="button" title="All organizations" aria-label="All organizations" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-slate-100 hover:text-ink" @click="back"><ChevronLeft class="h-5 w-5" /></button>
          <OrgTile :name="current.name" />
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-base font-semibold">{{ current.name }}</h2>
            <p class="truncate text-xs tabular-nums text-ink-muted">{{ planName(current.plan_key) }} plan · {{ seatText(current) }} seats used</p>
          </div>
          <span class="mr-1 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize" :class="state(current)">{{ orgState(current).label }}</span>
        </div>
        <div class="mt-1 flex gap-1 px-3" role="group" aria-label="Organization">
          <button v-for="[name, label] in TABS" :key="name" type="button" :aria-pressed="tab === name"
            class="-mb-px border-b-2 px-3 py-2 text-sm font-medium" :class="tab === name ? 'border-emerald-600 text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
            @click="tab = name">{{ label }}</button>
        </div>
      </div>

      <div v-if="tab === 'messages' && log" class="flex shrink-0 items-center gap-2 px-3 py-1 text-xs text-ink-muted">
        <span>Read at {{ readAt }}. Newer messages are not shown.</span>
        <button type="button" class="font-medium text-ink hover:underline disabled:opacity-50" :disabled="reading" @click="readMessages()">Read again (recorded)</button>
      </div>

      <!-- A tab stays as it was left, for each organization. -->
      <KeepAlive :max="8">
        <MembersView v-if="tab === 'people'" :key="`people:${current.id}`" is-dev :users="people" :loading="peopleLoading" :me-id="meId" :seats-used="seatsUsed"
          :external="external" :move-to="others" @changed="changed" />

        <GroupsPanel v-else-if="tab === 'groups'" :key="`groups:${current.id}`" :groups="groups" :users="members" :loading="peopleLoading"
          :add="addGroup" :set-members="setMembers" :rename="renameGroup" />

        <AuditChats v-else-if="tab === 'messages' && rows" :key="`messages:${current.id}`" :rows="rows" :matches="null" :users="inLog" :groups="groups" :has-older="false"
          :can-load-more="log?.more ?? false" :loading-more="reading" :searching="false" @load-more="readMessages(true)" />

        <OrgSettings v-else-if="tab === 'settings'" :key="`settings:${current.id}`" :org="current" :plans="all.plans" :reload="load"
          @said="note = $event" @failed="problem = $event" @deleted="deleted" />
      </KeepAlive>
      <EmptyState v-if="tab === 'messages' && !rows" :icon="ScrollText" large title="These are another organization's messages" hint="Each time you read them it is written in Activity.">
        <AppButton :loading="reading" @click="readMessages()">Read messages (recorded)</AppButton>
      </EmptyState>
    </template>

    <NewOrgDialog :open="adding" :plans="all.plans" @close="adding = false" @created="load" />

    <AppDialog :open="showRecord" title="Activity" size="lg" @close="showRecord = false">
      <LoadingRows v-if="!record" />
      <p v-else-if="!record.length" class="text-sm text-ink-muted">Nothing yet.</p>
      <table v-else class="w-full table-fixed text-sm">
        <tbody>
          <tr v-for="a in record" :key="a.id" class="border-b border-line-soft align-top last:border-0">
            <td class="w-[30%] py-1.5 pr-2 text-xs tabular-nums text-ink-muted">{{ when(a.at) }}</td>
            <td class="py-1.5">{{ a.action }}<template v-if="a.target"> · {{ a.target }}</template>
              <span class="block text-xs text-ink-muted">{{ a.org_name }}</span></td>
          </tr>
        </tbody>
      </table>
    </AppDialog>
  </div>
</template>
