<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import { allOrgs, everyone } from "../../lib/outside";
import { people as ownPeople } from "../../lib/directory";
import { resource } from "../../lib/resource";
import { MINUTES } from "../../lib/cache";
import { onRefresh } from "../../lib/refresh";
import { orgName, scope } from "./orgs";
import { RotateCw, Trash2 } from "lucide-vue-next";
import { supabase, type Profile } from "../../lib/supabase";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import { shortDate } from "./format";
import { vKeepScroll } from "../../lib/keepScroll";

// What people asked for through "Suggest a feature". What was read is shown at once on return, and read
// again when it has aged: no live subscription, so it costs next to nothing.
const props = defineProps<{ users: Profile[] }>();

interface FeatureRequest { id: string; user_id: string; message: string; app_version: string | null; done: boolean; created_at: string }
const LIMIT = 50;
const showDone = ref(false);
const problem = ref("");
const nameOf = (id: string) => props.users.find((u) => u.id === id)?.full_name ?? "Someone";
const orgOf = (id: string) => orgName(props.users.find((u) => u.id === id)?.org_id);

const explain = (error: { code?: string; message: string }) =>
  error.code === "PGRST205" || error.code === "42P01" ? "Run supabase/feature_requests.sql to set this up." : error.message;

// One list per organization picked, with or without the finished ones.
function listFor(orgId: string, done: boolean) {
  return resource<FeatureRequest[]>(`dev:requests:${orgId}:${done}`, async () => {
    let query = supabase.from("feature_requests").select("id, user_id, message, app_version, done, created_at");
    if (!done) query = query.eq("done", false);
    // Asked of the server, so "newest 50" means this organization's newest 50.
    const people = everyone.value.length ? everyone.value : ownPeople.value;
    if (orgId) query = query.in("user_id", people.filter((u) => u.org_id === orgId).map((u) => u.id));
    const { data, error } = await query.order("created_at", { ascending: false }).limit(LIMIT);
    if (error) throw new Error(explain(error));
    return (data ?? []) as FeatureRequest[];
  }, { ttl: 5 * MINUTES });
}
const current = computed(() => listFor(scope.value?.id ?? "", showDone.value));
const requests = computed(() => current.value.data.value ?? []);
const loading = computed(() => current.value.refreshing.value);
const load = () => current.value.refresh();
let offRefresh: (() => void) | null = null;
onActivated(() => {
  offRefresh = onRefresh(load);
  void current.value.ensure();
});
onDeactivated(() => offRefresh?.());
watch(current, (list) => { problem.value = ""; void list.ensure(); });

// A change is shown at once; the same list with the finished ones flipped is read again when next shown.
function changed(next: FeatureRequest[]) {
  current.value.set(next);
  listFor(scope.value?.id ?? "", !showDone.value).invalidate();
}

async function setDone(request: FeatureRequest, done: boolean) {
  problem.value = "";
  const { error } = await supabase.from("feature_requests").update({ done }).eq("id", request.id);
  if (error) return (problem.value = explain(error));
  changed(done && !showDone.value ? requests.value.filter((r) => r.id !== request.id)
    : requests.value.map((r) => (r.id === request.id ? { ...r, done } : r)));
}

const deleting = ref<FeatureRequest | null>(null);
async function remove() {
  const request = deleting.value;
  deleting.value = null;
  if (!request) return;
  problem.value = "";
  const { error } = await supabase.from("feature_requests").delete().eq("id", request.id);
  if (error) return (problem.value = explain(error));
  changed(requests.value.filter((r) => r.id !== request.id));
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex shrink-0 items-center gap-3 p-2">
      <label class="flex cursor-pointer items-center gap-1.5 px-1">
        <input v-model="showDone" type="checkbox" class="accent-emerald-600" /> Show done
      </label>
      <span class="text-ink-muted">newest {{ LIMIT }}</span>
      <AppButton variant="secondary" size="sm" class="ml-auto" :loading="loading" @click="load">
        <RotateCw v-if="!loading" class="h-3.5 w-3.5" /> Reload
      </AppButton>
    </div>
    <p v-if="problem || current.error.value" role="alert" class="shrink-0 px-3 pb-2 font-mono text-xs text-red-600 dark:text-red-400">{{ problem || current.error.value }}</p>

    <ul v-keep-scroll class="min-h-0 flex-1 overflow-auto border-t border-line-soft">
      <li v-for="r in requests" :key="r.id" data-request class="flex items-start gap-3 border-b border-line-soft px-3 py-2">
        <div class="min-w-0 flex-1">
          <p class="text-ink-muted">
            <span class="font-semibold text-ink">{{ nameOf(r.user_id) }}</span><template v-if="allOrgs.length && !scope"> · {{ orgOf(r.user_id) }}</template>
            · {{ shortDate(r.created_at) }}<template v-if="r.app_version"> · v{{ r.app_version }}</template>
            <span v-if="r.done" class="ml-1 font-semibold text-emerald-700 dark:text-emerald-400">Done</span>
          </p>
          <p class="mt-0.5 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{{ r.message }}</p>
        </div>
        <AppButton variant="secondary" size="sm" class="shrink-0" @click="setDone(r, !r.done)">{{ r.done ? "Reopen" : "Mark done" }}</AppButton>
        <button type="button" :aria-label="`Delete request from ${nameOf(r.user_id)}`" title="Delete"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-red-600"
          @click="deleting = r"><Trash2 class="h-4 w-4" /></button>
      </li>
      <li v-if="!requests.length && !loading && !problem && !current.error.value" class="px-3 py-3 text-ink-muted">
        {{ showDone ? "No requests yet." : "Nothing waiting." }}
      </li>
    </ul>

    <AppDialog :open="!!deleting" title="Delete request?" size="sm" @close="deleting = null">
      <p class="text-xs text-slate-600">It is removed for good. To keep a record, mark it done instead.</p>
      <template #footer>
        <AppButton variant="ghost" size="sm" @click="deleting = null">Cancel</AppButton>
        <AppButton variant="danger" size="sm" @click="remove">Delete</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
