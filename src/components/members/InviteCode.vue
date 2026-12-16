<script setup lang="ts">
// The other way in: a code sent to the company's group chat, with which people make their own sign-in
// from the sign-in page. One code per organization; the creator says how long it works.
import { computed, onActivated, onMounted, onUnmounted, ref, watch } from "vue";
import { Check, ClipboardCopy, Link2 } from "lucide-vue-next";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import AppSelect from "../ui/AppSelect.vue";
import type { Profile } from "../../lib/supabase";
import { inviteMessage, showCode, type Adding, type Invite } from "../../lib/members";

const props = defineProps<{
  list: Adding; // where the code last read is kept
  users: Profile[]; // who is in the organization: someone new means reading again
  freeSeats: number | null;
  blocked: string; // why nobody can be added right now, if they can't
  call: <T>(body: Record<string, unknown>) => Promise<{ data?: T; error?: string }>;
}>();

const invite = computed(() => props.list.invite);
const problem = ref("");
const busy = ref<"" | "read" | "new" | "expiry" | "off">("");

async function send(action: string, body: Record<string, unknown> = {}) {
  const list = props.list;
  const { data, error } = await props.call<Invite>({ action, ...body });
  problem.value = error ?? "";
  if (data) list.invite = data;
  return !!data;
}
async function read() {
  if (busy.value) return;
  busy.value = "read";
  await send("invite_get");
  busy.value = "";
}
onMounted(read);
onActivated(read); // coming back to a screen that was kept
watch(() => props.users.length, read);

// ---------- How long it works ----------
type Choice = "1" | "7" | "30" | "none" | "date";
const LASTS: { value: Choice; label: string }[] = [
  { value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" },
  { value: "none", label: "No end date" }, { value: "date", label: "Pick a date" },
];
const lasts = ref<Choice>("7"); // for the next code
const change = ref<Choice>(); // for the one that is on
const day = ref(""); // the picked date, as the date box gives it
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

// The moment a choice ends: null = never, undefined = a date is still to be picked.
function endOf(choice: Choice): string | null | undefined {
  if (choice === "none") return null;
  if (choice === "date") return day.value ? new Date(`${day.value}T23:59:59`).toISOString() : undefined;
  return new Date(Date.now() + Number(choice) * 86_400_000).toISOString();
}
const needsDay = (choice: Choice | undefined) => choice === "date" && !day.value;

async function make() {
  const expires_at = endOf(lasts.value);
  if (expires_at === undefined || busy.value) return;
  busy.value = "new";
  if (await send("invite_new", { expires_at })) replacing.value = false;
  busy.value = "";
}
async function setEnd() {
  const expires_at = change.value && endOf(change.value);
  if (expires_at === undefined || busy.value) return;
  busy.value = "expiry";
  await send("invite_expiry", { expires_at });
  busy.value = "";
  change.value = undefined;
}
// Picking anything but a date is the whole answer.
watch(change, (c) => { if (c && c !== "date") void setEnd(); });

const replacing = ref(false);
const stopping = ref(false);
async function turnOff() {
  if (busy.value) return;
  busy.value = "off";
  if (await send("invite_off")) stopping.value = false;
  busy.value = "";
}

// ---------- What is on screen ----------
const ended = computed(() => !!invite.value?.expires_at && new Date(invite.value.expires_at) <= new Date());
const date = (at: string, more: Intl.DateTimeFormatOptions = {}) => new Date(at).toLocaleDateString(undefined, {
  day: "numeric", month: "short", year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : "numeric", ...more,
});
const until = computed(() => {
  const at = invite.value?.expires_at;
  if (!at) return "Works until you turn it off";
  if (ended.value) return `Ended ${date(at)}. Make a new code.`;
  const soon = new Date(at).getTime() - Date.now() < 48 * 3600_000; // a day or two: the hour matters
  return `Works until ${date(at, soon ? { hour: "numeric", minute: "2-digit" } : {})}`;
});
function when(at: string) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "today" : days === 1 ? "yesterday" : date(at);
}

const copied = ref<"" | "message" | "code">("");
const copyFailed = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
async function copy(what: "message" | "code") {
  const code = invite.value!.code!;
  try {
    await navigator.clipboard.writeText(what === "message" ? inviteMessage(code) : showCode(code));
    copyFailed.value = false;
    copied.value = what;
    clearTimeout(timer);
    timer = setTimeout(() => (copied.value = ""), 2000);
  } catch { copyFailed.value = true; } // the code can still be selected and typed out
}
onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-auto p-4" data-invite>
    <p v-if="problem" role="alert" class="mb-2 shrink-0 rounded-lg bg-red-50 px-3 py-2 text-center text-sm text-red-600 dark:text-red-400">{{ problem }}</p>

    <div v-if="!invite" class="m-auto text-sm text-ink-muted" role="status">
      <span v-if="busy" class="block h-5 w-5 animate-spin rounded-full border-2 border-emerald-600/20 border-t-emerald-600" aria-label="Loading" />
      <AppButton v-else variant="secondary" size="sm" @click="read">Try again</AppButton>
    </div>

    <!-- ===== No code ===== -->
    <div v-else-if="!invite.code" class="m-auto flex w-full max-w-[420px] flex-col items-center gap-3 text-center">
      <Link2 class="h-9 w-9 text-ink-faint" aria-hidden="true" />
      <div>
        <h3 class="text-base font-semibold">Let people add themselves</h3>
        <p class="mt-1 text-balance text-sm text-ink-muted">Send a code to your group chat. Everyone makes their own login.</p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2 text-sm">
        <span class="text-ink-muted">Works for</span>
        <AppSelect v-model="lasts" :options="LASTS" label="Works for" class="w-40" />
        <input v-if="lasts === 'date'" v-model="day" type="date" :min="today()" aria-label="Last day" class="field w-40" />
      </div>
      <AppButton :disabled="!!blocked || needsDay(lasts)" :loading="busy === 'new'" @click="make">Make code</AppButton>
    </div>

    <!-- ===== A code ===== -->
    <div v-else class="m-auto flex w-full max-w-[420px] flex-col items-center gap-3 text-center">
      <p class="text-balance text-sm text-ink-muted">Send this to your group chat. Everyone makes their own login.</p>
      <div>
        <p class="select-all rounded-2xl border border-line bg-surface-muted px-6 py-3 font-mono text-2xl font-semibold tracking-widest"
          :class="ended ? 'text-ink-faint line-through' : ''" data-code>{{ showCode(invite.code) }}</p>
        <p class="mt-1.5 text-xs" :class="ended ? 'text-amber-700 dark:text-amber-400' : 'text-ink-muted'" data-until>{{ until }}</p>
        <p v-if="freeSeats === 0" class="mt-1 text-xs text-amber-700 dark:text-amber-400">No free seats. Add seats so people can join.</p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <AppButton size="sm" :disabled="ended" @click="copy('message')">
          <component :is="copied === 'message' ? Check : ClipboardCopy" class="h-3.5 w-3.5" /> {{ copied === "message" ? "Copied" : "Copy message" }}
        </AppButton>
        <AppButton variant="secondary" size="sm" :disabled="ended" @click="copy('code')">{{ copied === "code" ? "Copied" : "Copy code" }}</AppButton>
      </div>
      <p v-if="copyFailed" role="alert" class="text-xs text-red-600 dark:text-red-400">Couldn't copy. Select the code and copy it by hand.</p>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <AppSelect v-model="change" :options="LASTS" label="Change how long it works" placeholder="Change end date" class="w-44" :disabled="!!blocked || busy === 'expiry'" />
        <template v-if="change === 'date'">
          <input v-model="day" type="date" :min="today()" aria-label="Last day" class="field w-40" />
          <AppButton variant="secondary" size="sm" :disabled="!day" :loading="busy === 'expiry'" @click="setEnd">Set</AppButton>
        </template>
      </div>
      <div class="flex items-center gap-2">
        <AppButton variant="ghost" size="sm" :disabled="!!blocked" @click="replacing = true">New code</AppButton>
        <AppButton variant="ghost" size="sm" @click="stopping = true">Turn off</AppButton>
      </div>
    </div>

    <!-- ===== Who got in ===== -->
    <section v-if="invite?.joined.length" class="mx-auto mt-2 w-full max-w-[520px] shrink-0" aria-label="Joined with a code">
      <h3 class="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Joined with a code ({{ invite.joined.length }})</h3>
      <ul class="overflow-hidden rounded-xl border border-line text-sm">
        <li v-for="j in invite.joined" :key="j.id" class="flex items-center gap-3 border-b border-line-soft px-3 py-1.5 last:border-b-0" data-joined>
          <span class="min-w-0 flex-1 truncate">{{ j.full_name }}</span>
          <span class="min-w-0 flex-1 truncate text-ink-muted">{{ j.username }}</span>
          <span class="shrink-0 text-xs tabular-nums text-ink-muted">{{ when(j.at) }}</span>
        </li>
      </ul>
    </section>

    <AppDialog :open="replacing" size="sm" title="Make a new code?" @close="replacing = false">
      <p class="text-sm">The old code stops working.</p>
      <div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span class="text-ink-muted">Works for</span>
        <AppSelect v-model="lasts" :options="LASTS" label="Works for" class="w-40" />
        <input v-if="lasts === 'date'" v-model="day" type="date" :min="today()" aria-label="Last day" class="field w-40" />
      </div>
      <template #footer>
        <AppButton variant="ghost" @click="replacing = false">Cancel</AppButton>
        <AppButton :disabled="needsDay(lasts)" :loading="busy === 'new'" @click="make">Make new code</AppButton>
      </template>
    </AppDialog>
    <AppDialog :open="stopping" size="sm" title="Turn the code off?" @close="stopping = false">
      <p class="text-sm">Nobody can join with it any more. People who already joined stay.</p>
      <template #footer>
        <AppButton variant="ghost" @click="stopping = false">Cancel</AppButton>
        <AppButton variant="danger" :loading="busy === 'off'" @click="turnOff">Turn off</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
