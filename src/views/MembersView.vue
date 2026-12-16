<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowRightLeft, Crown, KeyRound, Megaphone, Pencil, Trash2, UserCheck, UserMinus, UserPlus } from "lucide-vue-next";
import AppButton from "../components/ui/AppButton.vue";
import AppDialog from "../components/ui/AppDialog.vue";
import AppSelect from "../components/ui/AppSelect.vue";
import RowMenu, { type MenuItem } from "../components/ui/RowMenu.vue";
import PageToolbar from "../components/ui/PageToolbar.vue";
import UserAvatar from "../components/UserAvatar.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import LoadingRows from "../components/ui/LoadingRows.vue";
import ScrollHint from "../components/ScrollHint.vue";
import AddPeople from "../components/members/AddPeople.vue";
import SignInList from "../components/members/SignInList.vue";
import { supabase, roleLabel, type Profile } from "../lib/supabase";
import { dropPerson, loadDirectory, mergePerson, patchPerson } from "../lib/directory";
import { org, room } from "../lib/org";
import { devAdmin } from "../lib/devAdmin";
import { chatRequest } from "../lib/outside";
import { MEMBER_ROLES, adding, callMembers, type MemberRole } from "../lib/members";

// The creator's tool for deciding who is in the organization: add people (components/members/AddPeople.vue)
// and manage everyone already here. A developer also uses it from Organizations, for an organization that is
// not the one signed in to: `external` says which, and `changed` asks for its people to be read again.
const props = defineProps<{
  users: Profile[]; meId: string; seatsUsed: number;
  isCreator?: boolean; isDev?: boolean;
  external?: { id: string; name: string; seats: number | null; blocked: string };
  loading?: boolean; // the people are still on their way
  moveTo?: { id: string; name: string }[]; // developers: where a person can be moved
}>();
const emit = defineEmits<{ changed: [] }>();

const seats = computed(() => (props.external ? props.external.seats : room.value.seats));
// Why nobody can be added right now, if they can't.
const blocked = computed(() => (props.external ? props.external.blocked
  : org.value?.suspended_at ? "Your organization is suspended."
    : room.value.shoutingBlocked ? "Your plan is not active. Update billing to add people." : ""));
const call = <T,>(body: Record<string, unknown>) => callMembers<T>(props.external ? { ...body, org_id: props.external.id } : body);
// The people and groups lists on screen elsewhere are my own organization's: another one's never go into them.
const merged = (row: Profile) => (props.external ? emit("changed") : mergePerson(row));
const patched = (id: string, patch: Partial<Profile>) => (props.external ? emit("changed") : patchPerson(id, patch));
const dropped = (id: string) => (props.external ? emit("changed") : dropPerson(id));

const list = adding(props.external?.id ?? "own"); // kept while this page is away
const note = ref("");
const failed = ref(false);
const say = (text: string, bad = false) => { note.value = text; failed.value = bad; };
// What opens the Add people pages says what is waiting there.
const addLabel = computed(() => (list.made.length ? `New sign-ins (${list.made.length})`
  : list.drafts.length ? `Add people (${list.drafts.length})` : "Add people"));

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
const reveal = ref<{ full_name: string; username: string; password: string } | null>(null);
// What is being asked about in a dialog, and about whom.
const asking = ref<{ kind: "delete" | "crown" | "move"; user: Profile } | null>(null);
function ask(kind: "delete" | "crown" | "move", user: Profile) {
  say("");
  destination.value = "";
  asking.value = { kind, user };
}
const working = ref<string | null>(null);

async function act<T>(u: Profile, body: Record<string, unknown>): Promise<T | undefined> {
  working.value = u.id;
  const { data, error } = await call<T>({ ...body, user_id: u.id });
  working.value = null;
  if (error) { say(error, true); return undefined; }
  return data;
}
async function resetPassword(u: Profile) {
  const r = await act<{ username: string; password: string }>(u, { action: "reset_password" });
  if (r) { reveal.value = { full_name: u.full_name, ...r }; say(""); }
}
async function setActive(u: Profile, active: boolean) {
  if (await act(u, { action: "set_active", active })) { patched(u.id, { disabled: !active }); say(active ? `${u.full_name} can sign in again.` : `${u.full_name} is deactivated.`); }
}
async function remove(u: Profile) {
  if (await act(u, { action: "delete" })) { asking.value = null; dropped(u.id); say(`${u.full_name} was deleted.`); }
}
async function setRole(u: Profile, role: MemberRole) {
  const { error } = await supabase.from("profiles").update({ role }).eq("id", u.id);
  if (error) say(error.message, true); else { patched(u.id, { role }); say(`${u.full_name} is now ${role}.`); }
}

// ---------- Name and department, for another organization (my own are edited under Users) ----------
const editing = ref<{ id: string; full_name: string; department: string } | null>(null);
const startEdit = (u: Profile) => { say(""); editing.value = { id: u.id, full_name: u.full_name, department: u.department }; };
async function saveEdit() {
  const e = editing.value;
  if (!e || !e.full_name.trim()) return;
  const patch = { full_name: e.full_name.trim(), department: e.department.trim() || "General" };
  working.value = e.id;
  const { error } = await supabase.from("profiles").update(patch).eq("id", e.id);
  working.value = null;
  if (error) return say(error.message, true);
  editing.value = null;
  say(`Saved ${patch.full_name}.`);
  patched(e.id, patch);
}

// ---------- Handing over the creator role, moving, shouting ----------
// A creator hands over to one of their admins; a developer may choose anyone active.
const canCrown = (u: Profile) => !u.disabled && u.role !== "owner" && u.role !== "developer" && u.id !== props.meId
  && (!!props.isDev || (!!props.isCreator && u.role === "admin"));
async function makeCreator(u: Profile) {
  if (!(await act(u, { action: "set_creator" }))) return;
  asking.value = null;
  say(`${u.full_name} is now the creator.`);
  if (props.external) emit("changed");
  else await loadDirectory().catch((e) => console.error("Load failed", e)); // two roles changed
}
const canMove = (u: Profile) => !!props.moveTo?.length && u.role !== "owner" && u.role !== "developer";
const destination = ref("");
async function move(u: Profile) {
  const to = props.moveTo?.find((o) => o.id === destination.value);
  if (!to) return;
  working.value = u.id;
  const { error } = await devAdmin({ action: "move", user_id: u.id, org_id: to.id });
  working.value = null;
  if (error) return say(error, true);
  asking.value = null;
  say(`${u.full_name} moved to ${to.name}.`);
  dropped(u.id);
}
const shout = (u: Profile) => { chatRequest.value = props.external ? { ...u, org_name: props.external.name } : u; };

// ---------- A row's ⋯ menu ----------
function actions(u: Profile): MenuItem[] {
  const items: MenuItem[] = [];
  if (canCrown(u)) items.push({ label: "Make creator", icon: Crown, run: () => ask("crown", u) });
  if (canMove(u)) items.push({ label: "Move to…", icon: ArrowRightLeft, run: () => ask("move", u) });
  if (u.role !== "developer" && !(u.role === "owner" && u.id !== props.meId && !props.isDev)) {
    items.push({ label: "New password", icon: KeyRound, run: () => void resetPassword(u) });
  }
  if (!locked(u)) {
    items.push(u.disabled ? { label: "Reactivate", icon: UserCheck, run: () => void setActive(u, true) }
      : { label: "Deactivate", icon: UserMinus, run: () => void setActive(u, false) });
    items.push({ label: "Delete", icon: Trash2, danger: true, run: () => ask("delete", u) });
  }
  return items;
}
const seatText = computed(() => (seats.value === null ? `${props.seatsUsed} ${props.seatsUsed === 1 ? "person" : "people"}`
  : `${props.seatsUsed} of ${seats.value} seats used`));
const ROLES = MEMBER_ROLES.map((r) => ({ value: r, label: r }));
const iconButton = "flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-slate-100 hover:text-ink";
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <AddPeople v-if="list.open" :list="list" :users="users" :seats-used="seatsUsed" :seats="seats" :blocked="blocked"
      :external="!!external" :call="call" :added="merged" />

    <!-- Everyone -->
    <template v-else>
      <PageToolbar v-model="query" placeholder="Search people" :no-tile="!!external">
        <template #end>
          <span class="text-xs tabular-nums text-ink-muted">{{ seatText }}</span>
          <AppButton size="sm" @click="list.open = true"><UserPlus class="h-3.5 w-3.5" /> {{ addLabel }}</AppButton>
        </template>
      </PageToolbar>
      <p v-if="note" role="status" class="shrink-0 px-3 py-2 text-sm" :class="failed ? 'bg-red-50 text-red-600 dark:text-red-400' : 'bg-surface-muted text-ink-muted'">{{ note }}</p>
      <ScrollHint>
        <table class="w-full table-fixed text-sm">
          <thead class="sticky top-0 z-10 bg-surface">
            <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
              <th class="px-3 py-2 font-medium">Person</th>
              <th class="w-[150px] px-2 py-2 font-medium">Role</th>
              <th class="w-[140px] px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in people" :key="u.id" class="border-b border-line-soft last:border-0 hover:bg-surface-muted">
              <td class="px-3 py-2">
                <span class="flex items-center gap-2.5">
                  <UserAvatar :user="u" size-class="h-8 w-8" />
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-2">
                      <span class="truncate font-medium text-slate-900">{{ u.full_name }}</span>
                      <span v-if="u.disabled" class="shrink-0 rounded-full bg-red-50 px-2 text-2xs font-medium text-red-600 dark:text-red-400">Deactivated</span>
                    </span>
                    <span class="block truncate text-xs text-ink-muted">{{ [u.username, u.department].filter(Boolean).join(" · ") }}</span>
                  </span>
                </span>
              </td>
              <td class="px-2 py-2">
                <span v-if="locked(u)" class="px-1.5 text-sm text-ink-muted">{{ roleLabel(u.role) }}</span>
                <AppSelect v-else :model-value="(u.role as MemberRole)" :options="ROLES" label="Role" class="w-full" @update:model-value="setRole(u, $event!)" />
              </td>
              <td class="px-3 py-2">
                <span class="flex items-center justify-end gap-1">
                  <button v-if="isDev && u.id !== meId && !u.disabled" type="button" :class="iconButton" :aria-label="`Shout ${u.full_name}`" title="Shout" @click="shout(u)"><Megaphone class="h-4 w-4" /></button>
                  <button v-if="external && u.role !== 'developer'" type="button" :class="iconButton" :aria-label="`Edit ${u.full_name}`" title="Edit" @click="startEdit(u)"><Pencil class="h-4 w-4" /></button>
                  <RowMenu v-if="actions(u).length" :label="`More actions for ${u.full_name}`" :items="actions(u)" />
                  <span v-else class="w-8" />
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <template v-if="!people.length">
          <LoadingRows v-if="loading" />
          <EmptyState v-else :icon="UserCheck" title="No one found" />
        </template>
      </ScrollHint>
    </template>

    <!-- Questions about one person -->
    <AppDialog :open="!!asking" size="sm" :title="asking?.kind === 'delete' ? 'Delete account' : asking?.kind === 'crown' ? 'Make creator' : 'Move to another organization'" @close="asking = null">
      <template v-if="asking">
        <p v-if="asking.kind === 'delete'" class="text-sm">Delete <strong>{{ asking.user.full_name }}</strong> and their messages for good?</p>
        <p v-else-if="asking.kind === 'crown'" class="text-sm">Make <strong>{{ asking.user.full_name }}</strong> the creator? {{ isCreator ? "You become an admin." : "The current creator becomes an admin." }}</p>
        <div v-else class="text-sm">Move <strong>{{ asking.user.full_name }}</strong> to
          <AppSelect v-model="destination" :options="(moveTo ?? []).map((o) => ({ value: o.id, label: o.name }))" label="Move to" placeholder="Choose an organization" class="mt-2 w-full" />
        </div>
        <p v-if="failed && note" role="alert" class="mt-2 text-sm text-red-600 dark:text-red-400">{{ note }}</p>
      </template>
      <template v-if="asking" #footer>
        <AppButton variant="ghost" @click="asking = null">{{ asking.kind === "delete" ? "Keep" : "Cancel" }}</AppButton>
        <AppButton v-if="asking.kind === 'delete'" variant="danger" :loading="working === asking.user.id" @click="remove(asking.user)">Delete</AppButton>
        <AppButton v-else-if="asking.kind === 'crown'" :loading="working === asking.user.id" @click="makeCreator(asking.user)">Make creator</AppButton>
        <AppButton v-else :disabled="!destination" :loading="working === asking.user.id" @click="move(asking.user)">Move</AppButton>
      </template>
    </AppDialog>

    <AppDialog :open="!!editing" size="sm" title="Edit person" @close="editing = null">
      <form v-if="editing" class="grid gap-3" @submit.prevent="saveEdit">
        <label class="text-sm">Full name<input v-model="editing.full_name" data-autofocus maxlength="80" aria-label="Edit full name" class="field mt-1" /></label>
        <label class="text-sm">Department<input v-model="editing.department" maxlength="60" aria-label="Edit department" class="field mt-1" /></label>
        <p v-if="failed && note" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ note }}</p>
        <button type="submit" class="hidden" aria-hidden="true" tabindex="-1">Save</button>
      </form>
      <template #footer>
        <AppButton variant="ghost" @click="editing = null">Cancel</AppButton>
        <AppButton :disabled="!editing?.full_name.trim()" :loading="working === editing?.id" @click="saveEdit">Save</AppButton>
      </template>
    </AppDialog>

    <!-- A new password, shown once: only its own button closes this -->
    <AppDialog :open="!!reveal" size="sm" title="New password" :closable="false" @close="() => {}">
      <template v-if="reveal">
        <p class="mb-3 text-sm">Shown once. Give it to them now.</p>
        <SignInList :rows="[reveal]" />
      </template>
      <template #footer>
        <AppButton @click="reveal = null">Done</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
