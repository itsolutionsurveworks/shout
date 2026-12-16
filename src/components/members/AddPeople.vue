<script setup lang="ts">
// Adding people, two ways. From a list, in three steps: give the names, check what Shout made of them, hand
// out the sign-ins. Or by invite code (InviteCode.vue), where everyone makes their own.
// Both are kept in lib/members.ts, so leaving this screen loses nothing.
import { computed, ref } from "vue";
import { Check, ChevronLeft, ChevronRight, CircleCheck, Download, FileSpreadsheet, Trash2, TriangleAlert, UserPlus } from "lucide-vue-next";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import AppSelect from "../ui/AppSelect.vue";
import SeatBar from "../ui/SeatBar.vue";
import InviteCode from "./InviteCode.vue";
import SignInList from "./SignInList.vue";
import type { Profile } from "../../lib/supabase";
import { readXlsxRows } from "../../lib/xlsx";
import {
  MEMBER_ROLES, USERNAME_RE, addNames, createAccounts, credentialsCsv, parseCsv, parsePasted, parseTable, tell,
  type Adding, type CreateResult, type ListedPerson, type MemberRole,
} from "../../lib/members";

const props = defineProps<{
  list: Adding; // the list being added
  users: Profile[]; // who is already in the organization
  seatsUsed: number; seats: number | null;
  blocked: string; // why nobody can be added right now, if they can't
  external?: boolean; // a developer adding to another organization
  call: <T>(body: Record<string, unknown>) => Promise<{ data?: T; error?: string }>;
  added: (row: Profile) => void;
}>();
const a = computed(() => props.list);
const taken = () => props.users.map((u) => u.username ?? "");
const ROLES = MEMBER_ROLES.map((r) => ({ value: r, label: r }));

// ---------- 1. Names ----------
const fileInput = ref<HTMLInputElement | null>(null);
const over = ref(false); // a file is being dragged over the page
const fromFile = ref("");
const typed = computed(() => parsePasted(a.value.pasted).length);
const count = computed(() => a.value.drafts.length + typed.value);

async function put(people: ListedPerson[]) {
  const before = a.value.drafts.length;
  await addNames(a.value, people, taken());
  return a.value.drafts.length - before;
}
async function readFile(file: File | undefined) {
  if (!file || a.value.busy) return;
  const list = a.value;
  list.busy = "reading";
  tell(list, "");
  fromFile.value = "";
  try {
    const ext = file.name.toLowerCase().split(".").pop();
    const people = ext === "xlsx" ? parseTable(await readXlsxRows(await file.arrayBuffer()))
      : ext === "csv" ? parseTable(parseCsv(await file.text()))
        : ext === "txt" ? parsePasted(await file.text())
          : null;
    if (!people) return tell(list, "Use an Excel file saved as .xlsx, or a .csv or .txt list. Older .xls files: open them in Excel and save as .xlsx.", true);
    const n = await put(people);
    if (n) fromFile.value = `${n} ${n === 1 ? "name" : "names"} added from ${file.name}`;
  } catch (e) {
    tell(list, e instanceof Error ? e.message : "Could not read that file.", true);
  } finally {
    list.busy = "";
  }
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  void readFile(file);
}
function onDrag(e: DragEvent) {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  over.value = true;
}
function onDrop(e: DragEvent) {
  over.value = false;
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  void readFile(e.dataTransfer.files[0]);
}
// Leaving for something inside the page is not leaving the page.
function onLeave(e: DragEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) over.value = false;
}

// What was typed joins the list, then on to checking it.
async function check() {
  if (a.value.busy || !count.value) return;
  const list = a.value;
  if (typed.value) {
    list.busy = "reading";
    tell(list, "");
    try { await put(parsePasted(list.pasted)); list.pasted = ""; }
    finally { list.busy = ""; }
  }
  fromFile.value = "";
  if (list.drafts.length) list.step = 2;
}

// ---------- 2. Check ----------
// What is wrong with a row, if anything (the database has the last word on usernames used elsewhere).
const problems = computed(() => {
  // While accounts are being made they turn up among the people before their rows leave this list, and would
  // each be called a duplicate of itself. The list was checked before starting, so nothing is judged now.
  if (a.value.busy === "creating") return new Map<number, string>();
  const used = new Map<string, number>();
  for (const d of a.value.drafts) used.set(d.username, (used.get(d.username) ?? 0) + 1);
  const m = new Map<number, string>();
  for (const d of a.value.drafts) {
    if (d.name.trim().length < 2) m.set(d.key, "Name is too short.");
    else if (!USERNAME_RE.test(d.username)) m.set(d.key, "3 to 30 letters, digits, dots, dashes or underscores.");
    else if ((used.get(d.username) ?? 0) > 1) m.set(d.key, "Used twice in this list.");
    else if (props.users.some((u) => u.username === d.username)) m.set(d.key, "Already in this organization.");
    else if (d.error) m.set(d.key, d.error);
  }
  return m;
});
const freeSeats = computed(() => (props.seats === null ? null : Math.max(0, props.seats - props.seatsUsed)));
const overSeats = computed(() => a.value.busy !== "creating" && freeSeats.value !== null && a.value.drafts.length > freeSeats.value);
const allSelected = computed(() => a.value.drafts.length > 0 && a.value.drafts.every((d) => d.selected));
const anySelected = computed(() => a.value.drafts.some((d) => d.selected));
const canCreate = computed(() => a.value.drafts.length > 0 && !problems.value.size && !overSeats.value && !a.value.busy && !props.blocked);
const bulkRole = ref<MemberRole>("receiver");
function toggleAll() { const v = !allSelected.value; for (const d of a.value.drafts) d.selected = v; }
function applyBulkRole() { for (const d of a.value.drafts) if (d.selected) d.role = bulkRole.value; }
function removeSelected() {
  a.value.drafts = a.value.drafts.filter((d) => !d.selected);
  if (!a.value.drafts.length) a.value.step = 1;
}
const create = () => {
  if (canCreate.value) void createAccounts(a.value, (body) => props.call<{ results: CreateResult[] }>(body), props.added);
};

// ---------- 3. Sign-ins ----------
function download() {
  const url = URL.createObjectURL(new Blob([credentialsCsv(a.value.made)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `shout-sign-ins-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  a.value.saved = true;
}
const asking = ref(false);
// Passwords go with this screen, so closing it without having taken them is asked about.
function finish(sure = false) {
  if (!a.value.saved && !sure) { asking.value = true; return; }
  asking.value = false;
  const list = a.value;
  list.made = [];
  list.saved = false;
  tell(list, "");
  if (list.drafts.length) list.step = 2;
  else { list.step = 1; list.open = false; }
}

// ---------- The two ways in ----------
const WAYS = [["list", "Add a list"], ["code", "Invite code"]] as const;
// ---------- The steps ----------
const STEPS = [[1, "Add names"], [2, "Check"], [3, "Sign-ins"]] as const;
const reachable = (n: 1 | 2 | 3) => !a.value.busy && (n === 1 || (n === 2 ? a.value.drafts.length > 0 : a.value.made.length > 0));
const bar = "flex shrink-0 items-center gap-3 border-t border-line px-3 py-2";
const cell = "h-control w-full rounded-md border border-transparent bg-transparent px-1.5 hover:border-line focus:border-emerald-500 focus:bg-surface focus:outline-none";
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <div class="flex shrink-0 items-center gap-3 border-b border-line p-2">
      <AppButton variant="ghost" size="sm" title="Back to people" @click="a.open = false"><ChevronLeft class="h-4 w-4" /> People</AppButton>
      <ol v-if="a.way === 'list'" class="flex min-w-0 items-center gap-1" aria-label="Steps">
        <li v-for="[n, label] in STEPS" :key="n" class="flex items-center gap-1">
          <span v-if="n > 1" class="h-px w-4 bg-line" aria-hidden="true" />
          <button type="button" :disabled="!reachable(n)" :aria-current="a.step === n ? 'step' : undefined"
            class="flex items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-sm font-medium"
            :class="a.step === n ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : reachable(n) ? 'text-slate-600 hover:bg-slate-100' : 'text-ink-faint'"
            @click="a.step = n">
            <span class="flex h-5 w-5 items-center justify-center rounded-full text-2xs font-semibold"
              :class="a.step === n ? 'bg-emerald-600 text-on-accent' : 'bg-slate-100'">{{ n }}</span>
            {{ label }}
          </button>
        </li>
      </ol>
      <span class="ml-auto flex shrink-0 items-center gap-2 pr-1 text-xs tabular-nums text-ink-muted">
        {{ seats === null ? `${seatsUsed} ${seatsUsed === 1 ? "person" : "people"}` : `${seatsUsed} of ${seats} seats used` }}
        <SeatBar :used="seatsUsed" :total="seats" />
      </span>
    </div>

    <!-- Only at the start of a list: further on there is a list in hand. -->
    <div v-if="a.way === 'code' || a.step === 1" role="tablist" aria-label="Ways to add people" class="flex shrink-0 justify-center gap-1 border-b border-line">
      <button v-for="[way, label] in WAYS" :key="way" type="button" role="tab" :aria-selected="a.way === way"
        class="-mb-px w-32 border-b-2 py-2 text-sm font-medium" :class="a.way === way ? 'border-emerald-600 text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
        @click="a.way = way">{{ label }}</button>
    </div>

    <p v-if="a.note && a.way === 'list'" role="status" class="shrink-0 px-3 py-2 text-sm" :class="a.bad ? 'bg-red-50 text-red-600 dark:text-red-400' : 'bg-surface-muted text-ink-muted'">{{ a.note }}</p>
    <p v-if="blocked" role="alert" class="shrink-0 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">{{ blocked }}</p>

    <InviteCode v-if="a.way === 'code'" :list="a" :users="users" :free-seats="freeSeats" :blocked="blocked" :call="call" />

    <!-- ===== 1. Names ===== -->
    <template v-else-if="a.step === 1">
      <div data-drop class="flex min-h-0 flex-1 flex-col overflow-auto p-4" @dragover="onDrag" @dragleave="onLeave" @drop="onDrop">
        <div class="m-auto flex w-full max-w-[520px] flex-col gap-3">
          <div class="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-6 text-center transition-colors"
            :class="over ? 'border-emerald-500 bg-emerald-50' : 'border-line bg-surface-muted'">
            <FileSpreadsheet class="h-9 w-9" :class="over ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-faint'" aria-hidden="true" />
            <p class="text-sm font-semibold">Drop your Excel or CSV list here</p>
            <input ref="fileInput" type="file" accept=".xlsx,.csv,.txt" class="hidden" @change="onPick" />
            <AppButton variant="secondary" size="sm" :loading="a.busy === 'reading'" @click="fileInput?.click()">Choose file</AppButton>
            <p class="text-balance text-xs text-ink-muted">Column A: full name. If you like, B: role (receiver, sender, admin) and C: department.</p>
            <p v-if="fromFile" class="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"><Check class="h-3.5 w-3.5" /> {{ fromFile }}</p>
          </div>
          <label class="text-sm font-medium text-slate-600">Or type or paste names, one per line
            <textarea v-model="a.pasted" rows="5" placeholder="Maria Santos&#10;John Cruz" aria-label="Names, one per line" class="field mt-1 block resize-none font-normal" @keydown.ctrl.enter.prevent="check" />
          </label>
        </div>
      </div>
      <div :class="bar">
        <span class="text-xs tabular-nums text-ink-muted">{{ count ? `${count} ${count === 1 ? "name" : "names"}` : "No names yet" }}</span>
        <AppButton class="ml-auto" :disabled="!count" :loading="a.busy === 'reading'" @click="check">Check names <ChevronRight class="h-4 w-4" /></AppButton>
      </div>
    </template>

    <!-- ===== 2. Check ===== -->
    <template v-else-if="a.step === 2">
      <div v-if="a.made.length" class="flex shrink-0 items-center gap-2 border-b border-line bg-emerald-50 px-3 py-2 text-sm">
        <CircleCheck class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        <span>{{ a.made.length }} {{ a.made.length === 1 ? "account was" : "accounts were" }} created.</span>
        <button type="button" class="font-semibold text-emerald-700 hover:underline dark:text-emerald-400" @click="a.step = 3">See their sign-ins</button>
      </div>
      <div class="flex h-row shrink-0 items-center gap-2 border-b border-line px-3 text-sm">
        <label class="flex items-center gap-2"><input type="checkbox" class="h-4 w-4 accent-emerald-600" :checked="allSelected" @change="toggleAll" /> Select all</label>
        <template v-if="anySelected">
          <AppSelect v-model="bulkRole" :options="ROLES" label="Role for selected" class="ml-2 w-32" />
          <AppButton variant="secondary" size="sm" @click="applyBulkRole">Set role</AppButton>
          <AppButton variant="ghost" size="sm" @click="removeSelected"><Trash2 class="h-3.5 w-3.5" /> Remove</AppButton>
        </template>
        <AppButton variant="ghost" size="sm" class="ml-auto" @click="a.step = 1"><UserPlus class="h-3.5 w-3.5" /> Add more names</AppButton>
      </div>
      <div class="min-h-0 flex-1 overflow-auto">
        <table class="w-full table-fixed text-sm">
          <thead class="sticky top-0 z-10 bg-surface">
            <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
              <th class="w-9 py-2" /><th class="w-[30%] px-1 py-2 font-medium">Name</th><th class="w-[24%] px-1 font-medium">Username</th><th class="w-[18%] px-1 font-medium">Role</th><th class="px-2 font-medium">Check</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in a.drafts" :key="d.key" data-draft class="border-b border-line-soft" :class="problems.get(d.key) ? 'bg-red-50' : ''">
              <td class="py-1 pl-3"><input v-model="d.selected" type="checkbox" class="h-4 w-4 accent-emerald-600" :aria-label="`Select ${d.name}`" /></td>
              <td class="px-1"><input v-model="d.name" maxlength="80" aria-label="Full name" :class="cell" /></td>
              <td class="px-1"><input v-model="d.username" maxlength="30" aria-label="Username" autocapitalize="none" spellcheck="false" :class="cell" @input="d.error = undefined" /></td>
              <td class="px-1 py-1"><AppSelect v-model="d.role" :options="ROLES" label="Role" class="w-full" /></td>
              <td class="px-2 text-xs">
                <span v-if="problems.get(d.key)" class="flex items-start gap-1 text-red-600 dark:text-red-400"><TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />{{ problems.get(d.key) }}</span>
                <Check v-else class="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-label="Ready" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="overSeats" class="shrink-0 border-t border-line bg-red-50 px-3 py-2 text-xs text-red-600 dark:text-red-400">This is more than the free seats. Remove some, or add seats {{ external ? "under Settings" : "under Manage billing" }}.</p>
      <div :class="bar">
        <span class="text-xs tabular-nums" :class="overSeats ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'">
          Adding {{ a.drafts.length }}<template v-if="freeSeats !== null"> · {{ freeSeats }} {{ freeSeats === 1 ? "seat" : "seats" }} free</template><template v-if="problems.size"> · {{ problems.size }} to fix</template>
        </span>
        <span v-if="a.busy === 'creating'" class="ml-auto text-xs tabular-nums text-ink-muted">{{ a.done }} of {{ a.total }}</span>
        <AppButton :class="a.busy === 'creating' ? '' : 'ml-auto'" :disabled="!canCreate" :loading="a.busy === 'creating'" @click="create">
          Create {{ a.drafts.length }} {{ a.drafts.length === 1 ? "account" : "accounts" }}
        </AppButton>
      </div>
    </template>

    <!-- ===== 3. Sign-ins ===== -->
    <template v-else>
      <div class="min-h-0 flex-1 overflow-auto p-4">
        <div class="mx-auto flex max-w-[640px] flex-col gap-3">
          <div class="flex flex-col items-center gap-1 text-center">
            <CircleCheck class="h-10 w-10 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 class="text-base font-semibold">{{ a.made.length }} {{ a.made.length === 1 ? "sign-in" : "sign-ins" }} created</h3>
          </div>
          <p class="rounded-lg bg-amber-50 px-3 py-2 text-center text-sm text-amber-700 dark:text-amber-400">Passwords are shown only now. Copy or download them before you press Done.</p>
          <SignInList :rows="a.made" @copied="a.saved = true">
            <AppButton variant="secondary" size="sm" @click="download"><Download class="h-3.5 w-3.5" /> Download CSV</AppButton>
          </SignInList>
        </div>
      </div>
      <div :class="bar">
        <span v-if="a.drafts.length" class="text-xs text-red-600 dark:text-red-400">{{ a.drafts.length }} {{ a.drafts.length === 1 ? "name still needs" : "names still need" }} fixing.</span>
        <span v-else-if="a.saved" class="text-xs text-ink-muted">Saved. You can close this.</span>
        <AppButton class="ml-auto" @click="finish()">Done</AppButton>
      </div>
    </template>

    <AppDialog :open="asking" size="sm" title="Close without saving?" @close="asking = false">
      <p class="text-sm">You haven't copied or downloaded these sign-ins. Once closed, the passwords can't be shown again.</p>
      <template #footer>
        <AppButton variant="ghost" @click="asking = false">Go back</AppButton>
        <AppButton variant="danger" @click="finish(true)">Close anyway</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
