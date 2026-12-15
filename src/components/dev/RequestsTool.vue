<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { RotateCw, Trash2 } from "lucide-vue-next";
import { supabase, type Profile } from "../../lib/supabase";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import { shortDate } from "./format";

// What people asked for through "Suggest a feature". Read when this tool is opened or refreshed:
// no live subscription, so it costs next to nothing.
const props = defineProps<{ users: Profile[] }>();

interface FeatureRequest { id: string; user_id: string; message: string; app_version: string | null; done: boolean; created_at: string }
const LIMIT = 50;
const requests = ref<FeatureRequest[]>([]);
const showDone = ref(false);
const loading = ref(false);
const problem = ref("");
const nameOf = (id: string) => props.users.find((u) => u.id === id)?.full_name ?? "Someone";

const explain = (error: { code?: string; message: string }) =>
  error.code === "PGRST205" || error.code === "42P01" ? "Run supabase/feature_requests.sql to set this up." : error.message;

let latest = 0;
async function load() {
  const mine = ++latest;
  loading.value = true;
  problem.value = "";
  let query = supabase.from("feature_requests").select("id, user_id, message, app_version, done, created_at");
  if (!showDone.value) query = query.eq("done", false);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(LIMIT);
  if (mine !== latest) return; // a newer load has taken over
  loading.value = false;
  if (error) problem.value = explain(error);
  else requests.value = (data ?? []) as FeatureRequest[];
}
onMounted(load);
watch(showDone, load);

async function setDone(request: FeatureRequest, done: boolean) {
  problem.value = "";
  const { error } = await supabase.from("feature_requests").update({ done }).eq("id", request.id);
  if (error) return (problem.value = explain(error));
  request.done = done;
  if (done && !showDone.value) requests.value = requests.value.filter((r) => r.id !== request.id);
}

const deleting = ref<FeatureRequest | null>(null);
async function remove() {
  const request = deleting.value;
  deleting.value = null;
  if (!request) return;
  problem.value = "";
  const { error } = await supabase.from("feature_requests").delete().eq("id", request.id);
  if (error) return (problem.value = explain(error));
  requests.value = requests.value.filter((r) => r.id !== request.id);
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
    <p v-if="problem" role="alert" class="shrink-0 px-3 pb-2 font-mono text-xs text-red-600 dark:text-red-400">{{ problem }}</p>

    <ul class="min-h-0 flex-1 overflow-auto border-t border-line-soft">
      <li v-for="r in requests" :key="r.id" data-request class="flex items-start gap-3 border-b border-line-soft px-3 py-2">
        <div class="min-w-0 flex-1">
          <p class="text-ink-muted">
            <span class="font-semibold text-ink">{{ nameOf(r.user_id) }}</span>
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
      <li v-if="!requests.length && !loading && !problem" class="px-3 py-3 text-ink-muted">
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
