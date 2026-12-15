<script setup lang="ts">
import { computed, ref } from "vue";
import { Check, ClipboardCopy, Download, FileSpreadsheet, KeyRound, Plus, Trash2, UserCheck, UserMinus, X } from "lucide-vue-next";
import AppButton from "../components/ui/AppButton.vue";
import SearchBox from "../components/ui/SearchBox.vue";
import UserAvatar from "../components/UserAvatar.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import ScrollHint from "../components/ScrollHint.vue";
import { supabase, roleLabel, type Profile } from "../lib/supabase";
import { dropPerson, mergePerson, patchPerson } from "../lib/directory";
import { room } from "../lib/org";
import { readXlsxRows } from "../lib/xlsx";
import {
  MEMBER_ROLES, USERNAME_RE, callMembers, credentialsCsv, credentialsText, parseCsv, parsePasted, parseTable,
  suggestUsernames, takenAmong, type CreateResult, type ListedPerson, type MemberRole,
} from "../lib/members";

// The creator's tool for deciding who is in the organization: add people from a list (Excel, CSV, pasted
// names, or one by one), see the sign-ins Shout makes for them once, and manage everyone already here.
const props = defineProps<{ users: Profile[]; meId: string; seatsUsed: number }>();

const tab = ref<"people" | "add">("people");
const note = ref("");
const failed = ref(false);
const say = (text: string, bad = false) => { note.value = text; failed.value = bad; };

// ---------- Add people ----------
interface Draft { key: number; name: string; username: string; role: MemberRole; department: string; selected: boolean; error?: string }
let nextKey = 1;
const drafts = ref<Draft[]>([]);
const pasted = ref("");
const single = ref("");
const reading = ref(false);
const creating = ref(false);
const progress = ref({ done: 0, total: 0 });
const bulkRole = ref<MemberRole>("receiver");
const fileInput = ref<HTMLInputElement | null>(null);
const MAX_LIST = 500;

// Everyone is added as a receiver unless the list says otherwise.
async function addPeople(list: ListedPerson[]) {
  const room_ = MAX_LIST - drafts.value.length;
  const people = list.slice(0, Math.max(0, room_));
  if (!people.length) return say("The list is empty.", true);
  const names = people.map((p) => p.name);
  const known = new Set([...props.users.map((u) => u.username ?? ""), ...drafts.value.map((d) => d.username)]);
  // Ask the database which suggestions are used by other organizations, and suggest again around them.
  const remote = new Set<string>();
  let picks: string[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    picks = suggestUsernames(names, new Set([...known, ...remote]));
    const hits = await takenAmong(picks);
    if (!hits.size) break;
    hits.forEach((h) => remote.add(h));
  }
  drafts.value.push(...people.map((p, i): Draft => ({
    key: nextKey++, name: p.name, username: picks[i], role: p.role ?? "receiver", department: p.department ?? "", selected: false,
  })));
  say(list.length > people.length ? `Added ${people.length}. The list is limited to ${MAX_LIST} at a time.` : `Added ${people.length}. Check the usernames, then create the accounts.`);
}

async function addPasted() {
  const list = parsePasted(pasted.value);
  pasted.value = "";
  await addPeople(list);
}
async function addSingle() {
  const name = single.value.trim();
  if (!name) return;
  single.value = "";
  await addPeople([{ name }]);
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  reading.value = true;
  try {
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext === "xlsx") await addPeople(parseTable(await readXlsxRows(await file.arrayBuffer())));
    else if (ext === "csv") await addPeople(parseTable(parseCsv(await file.text())));
    else if (ext === "txt") await addPeople(parsePasted(await file.text()));
    else say("Use an Excel file saved as .xlsx, or a .csv or .txt list. Older .xls files: open them in Excel and save as .xlsx.", true);
  } catch (err) {
    say(err instanceof Error ? err.message : "Could not read that file.", true);
  } finally {
    reading.value = false;
  }
}

// What is wrong with a row, if anything (the database has the last word on usernames used elsewhere).
const problems = computed(() => {
  const count = new Map<string, number>();
  for (const d of drafts.value) count.set(d.username, (count.get(d.username) ?? 0) + 1);
  const m = new Map<number, string>();
  for (const d of drafts.value) {
    if (d.name.trim().length < 2) m.set(d.key, "Name is too short.");
    else if (!USERNAME_RE.test(d.username)) m.set(d.key, "3 to 30 letters, digits, dots, dashes or underscores.");
    else if ((count.get(d.username) ?? 0) > 1) m.set(d.key, "Used twice in this list.");
    else if (props.users.some((u) => u.username === d.username)) m.set(d.key, "Already in your organization.");
    else if (d.error) m.set(d.key, d.error);
  }
  return m;
});

const freeSeats = computed(() => (room.value.seats === null ? null : Math.max(0, room.value.seats - props.seatsUsed)));
const overSeats = computed(() => freeSeats.value !== null && drafts.value.length > freeSeats.value);
const allSelected = computed(() => drafts.value.length > 0 && drafts.value.every((d) => d.selected));
const anySelected = computed(() => drafts.value.some((d) => d.selected));
const canCreate = computed(() => drafts.value.length > 0 && !problems.value.size && !overSeats.value && !creating.value && !room.value.shoutingBlocked);

function toggleAll() { const v = !allSelected.value; for (const d of drafts.value) d.selected = v; }
function applyBulkRole() { for (const d of drafts.value) if (d.selected) d.role = bulkRole.value; }
function removeSelected() { drafts.value = drafts.value.filter((d) => !d.selected); }

// What was just made. Passwords exist only here: they are not stored anywhere readable.
interface Made { full_name: string; username: string; password: string; role: string }
const made = ref<Made[]>([]);
const CHUNK = 25;

async function createAll() {
  creating.value = true;
  say("");
  progress.value = { done: 0, total: drafts.value.length };
  for (const d of drafts.value) d.error = undefined;
  let stop = false;
  while (drafts.value.length && !stop) {
    const batch = drafts.value.slice(0, CHUNK);
    const { data, error } = await callMembers<{ results: CreateResult[] }>({
      action: "create",
      members: batch.map((d) => ({ full_name: d.name.trim(), username: d.username, role: d.role, department: d.department || undefined })),
    });
    if (error || !data) { say(error ?? "Something went wrong.", true); break; }
    const keep: Draft[] = [];
    data.results.forEach((r, i) => {
      const d = batch[i];
      if (r.status === "created" && r.password) { if (r.profile) mergePerson(r.profile); made.value.push({ full_name: d.name.trim(), username: r.username, password: r.password, role: d.role }); progress.value.done++; }
      else { d.error = r.error ?? "Could not create this account."; keep.push(d); stop = true; }
    });
    // A row that could not be made stays in the list with its reason; the rest of the list is untouched.
    drafts.value = [...keep, ...drafts.value.slice(CHUNK)];
    if (keep.length) break;
  }
  creating.value = false;
  if (made.value.length && !drafts.value.length) say(`Created ${made.value.length} accounts. Save the sign-ins below now.`);
  else if (drafts.value.some((d) => d.error)) say("Some accounts were not created. Fix the marked rows and try again.", true);
}

async function copyCredentials() {
  try { await navigator.clipboard.writeText(credentialsText(made.value)); say("Copied. Paste it into Excel or a document."); }
  catch { say("Could not copy. Use Download instead.", true); }
}
function downloadCredentials() {
  const url = URL.createObjectURL(new Blob([credentialsCsv(made.value)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `shout-sign-ins-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------- Everyone already here ----------
const query = ref("");
const people = computed(() => {
  const q = query.value.trim().toLowerCase();
  return props.users
    .filter((u) => !q || u.full_name.toLowerCase().includes(q) || (u.username ?? "").includes(q))
    .slice()
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
});
const locked = (u: Profile) => u.role === "owner" || u.role === "developer" || u.id === props.meId;
const reveal = ref<{ username: string; password: string } | null>(null);
const confirming = ref<string | null>(null);
const working = ref<string | null>(null);

async function act<T>(u: Profile, body: Record<string, unknown>): Promise<T | undefined> {
  working.value = u.id;
  const { data, error } = await callMembers<T>({ ...body, user_id: u.id });
  working.value = null;
  if (error) { say(error, true); return undefined; }
  return data;
}
async function resetPassword(u: Profile) {
  const r = await act<{ username: string; password: string }>(u, { action: "reset_password" });
  if (r) { reveal.value = r; say(""); }
}
async function setActive(u: Profile, active: boolean) {
  if (await act(u, { action: "set_active", active })) { patchPerson(u.id, { disabled: !active }); say(active ? `${u.full_name} can sign in again.` : `${u.full_name} is deactivated.`); }
}
async function remove(u: Profile) {
  confirming.value = null;
  if (await act(u, { action: "delete" })) { dropPerson(u.id); say(`${u.full_name} was deleted.`); }
}
async function setRole(u: Profile, e: Event) {
  const el = e.target as HTMLSelectElement;
  const { error } = await supabase.from("profiles").update({ role: el.value }).eq("id", u.id);
  if (error) { el.value = u.role; say(error.message, true); } else { patchPerson(u.id, { role: el.value as Profile["role"] }); say(`${u.full_name} is now ${el.value}.`); }
}
</script>

<template>
  <div class="view-in flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <div class="flex shrink-0 items-center gap-2 border-b border-line p-2">
      <div class="flex gap-1" role="group" aria-label="Members">
        <button type="button" :aria-pressed="tab === 'people'" class="rounded-full px-3 py-1 text-sm font-medium"
          :class="tab === 'people' ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
          @click="tab = 'people'">Everyone ({{ users.length }})</button>
        <button type="button" :aria-pressed="tab === 'add'" class="rounded-full px-3 py-1 text-sm font-medium"
          :class="tab === 'add' ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
          @click="tab = 'add'">Add people{{ drafts.length ? ` (${drafts.length})` : "" }}</button>
      </div>
      <span class="ml-auto pr-1 text-xs tabular-nums text-ink-muted">
        {{ room.seats === null ? `${seatsUsed} people` : `${seatsUsed} of ${room.seats} seats used` }}
      </span>
    </div>

    <p v-if="note" role="status" class="shrink-0 px-3 py-2 text-sm" :class="failed ? 'bg-red-50 text-red-600 dark:text-red-400' : 'bg-surface-muted text-ink-muted'">{{ note }}</p>

    <!-- A new password, shown once -->
    <div v-if="reveal" class="shrink-0 border-b border-line bg-surface-muted px-3 py-2 text-sm">
      New password for <strong>{{ reveal.username }}</strong>:
      <code class="ml-1 rounded bg-surface px-1.5 py-0.5 font-mono">{{ reveal.password }}</code>
      <span class="ml-2 text-xs text-ink-muted">Shown once. Give it to them now.</span>
      <button type="button" class="ml-2 rounded p-1 text-ink-faint hover:bg-slate-100 hover:text-slate-900" aria-label="Done" title="Done" @click="reveal = null"><X class="inline h-3.5 w-3.5" /></button>
    </div>

    <!-- Everyone -->
    <template v-if="tab === 'people'">
      <div class="shrink-0 border-b border-line p-2"><SearchBox v-model="query" placeholder="Search people" class="w-[271px]" /></div>
      <ScrollHint>
        <table class="w-full table-fixed text-sm">
          <thead class="sticky top-0 z-10 bg-surface">
            <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
              <th class="w-[34%] px-3 py-2 font-medium">Person</th>
              <th class="w-[15%] px-2 py-2 font-medium">Role</th>
              <th class="w-[51%] px-2 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in people" :key="u.id" class="border-b border-line-soft last:border-0 hover:bg-surface-muted">
              <td class="px-3 py-1.5">
                <span class="flex items-center gap-2.5">
                  <UserAvatar :user="u" size-class="h-8 w-8" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium text-slate-900">{{ u.full_name }}</span>
                    <span class="block truncate text-xs text-ink-muted">{{ u.username }}<template v-if="u.disabled"> · deactivated</template></span>
                  </span>
                </span>
              </td>
              <td class="px-2 py-1.5">
                <span v-if="locked(u)" class="text-sm text-ink-muted">{{ roleLabel(u.role) }}</span>
                <select v-else :value="u.role" aria-label="Role" class="h-control w-full rounded-md border border-line bg-surface px-1.5 text-sm focus:border-emerald-500 focus:outline-none" @change="setRole(u, $event)">
                  <option v-for="r in MEMBER_ROLES" :key="r" :value="r">{{ r }}</option>
                </select>
              </td>
              <td class="px-2 py-1.5">
                <span v-if="confirming === u.id" class="flex flex-wrap items-center gap-1.5 text-xs">
                  <span class="text-red-600 dark:text-red-400">Delete {{ u.full_name }} and their messages for good?</span>
                  <AppButton variant="danger" size="sm" :loading="working === u.id" @click="remove(u)">Delete</AppButton>
                  <AppButton variant="secondary" size="sm" @click="confirming = null">Keep</AppButton>
                </span>
                <span v-else class="flex flex-wrap items-center gap-1.5">
                  <AppButton variant="secondary" size="sm" :disabled="working === u.id || u.role === 'developer' || (u.role === 'owner' && u.id !== meId)" @click="resetPassword(u)"><KeyRound class="h-3.5 w-3.5" /> New password</AppButton>
                  <template v-if="!locked(u)">
                    <AppButton v-if="u.disabled" variant="secondary" size="sm" :disabled="working === u.id" @click="setActive(u, true)"><UserCheck class="h-3.5 w-3.5" /> Reactivate</AppButton>
                    <AppButton v-else variant="secondary" size="sm" :disabled="working === u.id" @click="setActive(u, false)"><UserMinus class="h-3.5 w-3.5" /> Deactivate</AppButton>
                    <AppButton variant="ghost" size="sm" :disabled="working === u.id" title="Delete account" @click="confirming = u.id"><Trash2 class="h-3.5 w-3.5" /> Delete</AppButton>
                  </template>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <EmptyState v-if="!people.length" :icon="UserCheck" title="No one found" />
      </ScrollHint>
    </template>

    <!-- Add people -->
    <div v-else class="flex min-h-0 flex-1 flex-col overflow-auto">
      <!-- What was just made -->
      <section v-if="made.length" class="border-b border-line bg-surface-muted p-3">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-sm font-semibold">{{ made.length }} sign-ins created</h3>
          <span class="text-xs text-red-600 dark:text-red-400">Passwords are shown only now. Copy or download them before you leave.</span>
          <span class="ml-auto flex gap-1.5">
            <AppButton variant="secondary" size="sm" @click="copyCredentials"><ClipboardCopy class="h-3.5 w-3.5" /> Copy</AppButton>
            <AppButton variant="secondary" size="sm" @click="downloadCredentials"><Download class="h-3.5 w-3.5" /> Download CSV</AppButton>
            <AppButton size="sm" @click="made = []"><Check class="h-3.5 w-3.5" /> I've saved them</AppButton>
          </span>
        </div>
        <table class="mt-2 w-full table-fixed text-sm">
          <thead><tr class="text-left text-xs uppercase tracking-wide text-ink-muted"><th class="w-[40%] py-1 font-medium">Name</th><th class="w-[25%] font-medium">Username</th><th class="font-medium">Password</th></tr></thead>
          <tbody>
            <tr v-for="m in made" :key="m.username" class="border-t border-line-soft">
              <td class="truncate py-1 pr-2">{{ m.full_name }}</td><td class="truncate pr-2">{{ m.username }}</td><td class="font-mono">{{ m.password }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- Where names come from -->
      <section class="grid gap-3 border-b border-line p-3 min-[900px]:grid-cols-2">
        <div>
          <h3 class="text-sm font-semibold">Upload a list</h3>
          <p class="mt-0.5 text-xs text-ink-muted">Excel (.xlsx) or CSV. Column A: full name. Optional: B role (receiver, sender, admin), C department.</p>
          <input ref="fileInput" type="file" accept=".xlsx,.csv,.txt" class="hidden" @change="onFile" />
          <AppButton variant="secondary" size="sm" class="mt-2" :loading="reading" @click="fileInput?.click()"><FileSpreadsheet class="h-3.5 w-3.5" /> Choose file</AppButton>
          <form class="mt-3 flex gap-1.5" @submit.prevent="addSingle">
            <input v-model="single" placeholder="Or add one person: full name" aria-label="Full name" maxlength="80"
              class="h-control min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 text-sm placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
            <AppButton type="submit" size="sm" :disabled="!single.trim()"><Plus class="h-3.5 w-3.5" /> Add</AppButton>
          </form>
        </div>
        <div>
          <h3 class="text-sm font-semibold">Or paste names</h3>
          <textarea v-model="pasted" rows="4" placeholder="One full name per line" aria-label="Names, one per line"
            class="mt-1 w-full resize-y rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
          <AppButton size="sm" class="mt-1" :disabled="!pasted.trim()" @click="addPasted">Add to list</AppButton>
        </div>
      </section>

      <!-- The list to be created -->
      <section v-if="drafts.length" class="min-h-0 flex-1 p-3">
        <div class="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <label class="flex items-center gap-1.5"><input type="checkbox" class="h-4 w-4 accent-emerald-600" :checked="allSelected" @change="toggleAll" /> Select all</label>
          <template v-if="anySelected">
            <select v-model="bulkRole" aria-label="Role for selected" class="h-control rounded-md border border-line bg-surface px-1.5 text-sm">
              <option v-for="r in MEMBER_ROLES" :key="r" :value="r">{{ r }}</option>
            </select>
            <AppButton variant="secondary" size="sm" @click="applyBulkRole">Set role for selected</AppButton>
            <AppButton variant="ghost" size="sm" @click="removeSelected"><Trash2 class="h-3.5 w-3.5" /> Remove selected</AppButton>
          </template>
          <span class="ml-auto text-xs tabular-nums" :class="overSeats ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'">
            Adding {{ drafts.length }}<template v-if="freeSeats !== null"> · {{ freeSeats }} seats free</template>
          </span>
        </div>
        <p v-if="overSeats" class="mb-2 text-xs text-red-600 dark:text-red-400">This is more than your free seats. Remove some, or add seats under Manage billing.</p>
        <table class="w-full table-fixed text-sm">
          <thead><tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
            <th class="w-8 py-1" /><th class="w-[36%] px-1 font-medium">Name</th><th class="w-[26%] px-1 font-medium">Username</th><th class="w-[16%] px-1 font-medium">Role</th><th class="px-1 font-medium">Check</th>
          </tr></thead>
          <tbody>
            <tr v-for="d in drafts" :key="d.key" class="border-t border-line-soft">
              <td class="py-1"><input v-model="d.selected" type="checkbox" class="h-4 w-4 accent-emerald-600" :aria-label="`Select ${d.name}`" /></td>
              <td class="px-1"><input v-model="d.name" maxlength="80" aria-label="Full name" class="h-control w-full rounded-md border border-transparent bg-transparent px-1.5 hover:border-line focus:border-emerald-500 focus:bg-surface focus:outline-none" /></td>
              <td class="px-1"><input v-model="d.username" maxlength="30" aria-label="Username" autocapitalize="none" spellcheck="false" class="h-control w-full rounded-md border border-transparent bg-transparent px-1.5 hover:border-line focus:border-emerald-500 focus:bg-surface focus:outline-none" @input="d.error = undefined" /></td>
              <td class="px-1"><select v-model="d.role" aria-label="Role" class="h-control w-full rounded-md border border-transparent bg-transparent px-1 text-sm hover:border-line focus:border-emerald-500 focus:outline-none"><option v-for="r in MEMBER_ROLES" :key="r" :value="r">{{ r }}</option></select></td>
              <td class="px-1 text-xs"><span v-if="problems.get(d.key)" class="text-red-600 dark:text-red-400">{{ problems.get(d.key) }}</span><Check v-else class="h-4 w-4 text-emerald-600" aria-label="Ready" /></td>
            </tr>
          </tbody>
        </table>
        <div class="mt-3 flex items-center gap-3">
          <AppButton :disabled="!canCreate" :loading="creating" @click="createAll">Create {{ drafts.length }} {{ drafts.length === 1 ? "account" : "accounts" }}</AppButton>
          <span v-if="creating" class="text-xs tabular-nums text-ink-muted">{{ progress.done }} of {{ progress.total }}</span>
          <span v-else-if="room.shoutingBlocked" class="text-xs text-red-600 dark:text-red-400">Your plan is not active. Update billing to add people.</span>
        </div>
      </section>
      <EmptyState v-else-if="!made.length" :icon="FileSpreadsheet" title="No one in the list yet" hint="Upload a file, paste names, or add one person above. Shout suggests a username for each and makes a password." />
    </div>
  </div>
</template>
