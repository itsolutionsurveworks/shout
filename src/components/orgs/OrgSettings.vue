<script setup lang="ts">
// One organization's settings, for the developer: its details, plan and seats, and switching it off or
// deleting it. Every change goes through the dev-admin function, which records it.
import { computed, onDeactivated, ref, watch } from "vue";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import AppSelect from "../ui/AppSelect.vue";
import SeatBar from "../ui/SeatBar.vue";
import LogoDialog from "./LogoDialog.vue";
import { devAdmin, type OrgRow, type PlanOption } from "../../lib/devAdmin";
import { org as myOrg } from "../../lib/org";
import { logoUrl } from "../../lib/orgLogo";

const props = defineProps<{ org: OrgRow; plans: PlanOption[]; reload: () => Promise<void> }>();
const emit = defineEmits<{ said: [note: string]; failed: [problem: string]; deleted: [name: string] }>();

const planOptions = computed(() => props.plans.map((p) => ({ value: p.key, label: p.name })));
const form = ref({ name: "", plan_key: "", seats: "" as number | "", billing_email: "" });
function fill() {
  const o = props.org;
  form.value = { name: o.name, plan_key: o.plan_key, seats: o.seat_limit_override ?? "", billing_email: o.billing_email ?? "" };
}
fill();
const unsaved = (o: OrgRow) => {
  const f = form.value;
  return f.name !== o.name || f.plan_key !== o.plan_key || (f.seats === "" ? null : Number(f.seats)) !== o.seat_limit_override
    || f.billing_email !== (o.billing_email ?? "");
};
const dirty = computed(() => unsaved(props.org));
// The organization changed underneath (this screen is kept): the fields follow, unless something was typed.
watch(() => props.org, (_, before) => { if (!unsaved(before)) fill(); });

const saving = ref(false);
async function save() {
  saving.value = true;
  emit("said", "");
  const { error } = await devAdmin({ action: "update", org_id: props.org.id, name: form.value.name, plan_key: form.value.plan_key,
    seats: form.value.seats === "" ? null : form.value.seats, billing_email: form.value.billing_email });
  saving.value = false;
  emit("failed", error ?? "");
  if (error) return;
  await props.reload();
  fill(); // as the server has it, so nothing reads as unsaved
  emit("said", "Saved.");
}

const suspending = ref(false);
async function suspend(on: boolean) {
  saving.value = true;
  const { error } = await devAdmin({ action: "suspend", org_id: props.org.id, on });
  saving.value = false;
  suspending.value = false;
  emit("failed", error ?? "");
  if (error) return;
  await props.reload();
  emit("said", on ? "Suspended. Nobody there can shout." : "Suspension lifted.");
}

const editingLogo = ref(false);
onDeactivated(() => { editingLogo.value = false; }); // the window is drawn outside this view
async function logoSaved(change: object) {
  if (myOrg.value?.id === props.org.id) myOrg.value = { ...myOrg.value, ...change };
  await props.reload();
}

const askDelete = ref(false);
const deleting = ref(false);
const confirmName = ref("");
const deleteError = ref("");
function startDelete() {
  confirmName.value = deleteError.value = "";
  askDelete.value = true;
}
async function remove() {
  const { id, name } = props.org;
  if (confirmName.value !== name) return;
  deleting.value = true;
  const { error } = await devAdmin({ action: "delete", org_id: id, confirm: confirmName.value });
  deleting.value = false;
  deleteError.value = error ?? "";
  if (error) return;
  askDelete.value = false;
  emit("deleted", name);
}

// A settings card: what it is about on the left, its boxes on the right.
const card = "grid grid-cols-[200px_minmax(0,1fr)] gap-6 rounded-xl border border-line p-5";
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto p-4">
    <div class="mx-auto flex max-w-[760px] flex-col gap-4">
      <form class="flex flex-col gap-4" @submit.prevent="save">
        <section :class="card">
          <div>
            <h3 class="text-sm font-semibold">Details</h3>
            <p class="mt-1 text-xs text-ink-muted">What the organization is called, and where its receipts go.</p>
          </div>
          <div class="grid gap-3">
            <label class="text-sm">Name<input v-model="form.name" maxlength="60" class="field mt-1" /></label>
            <label class="text-sm">Billing email<input v-model="form.billing_email" type="email" class="field mt-1" /></label>
          </div>
        </section>
        <section :class="card">
          <div>
            <h3 class="text-sm font-semibold">Plan and seats</h3>
            <p class="mt-1 text-xs text-ink-muted">What they can use, and how many people can join.</p>
            <p class="mt-2 flex items-center gap-2 text-xs font-medium tabular-nums">
              {{ org.seat_limit === null ? `${org.seats_used} people` : `${org.seats_used} of ${org.seat_limit} seats used` }}
              <SeatBar :used="org.seats_used" :total="org.seat_limit" />
            </p>
          </div>
          <div class="grid content-start gap-3">
            <div class="text-sm">Plan<AppSelect v-model="form.plan_key" :options="planOptions" label="Plan" class="mt-1 w-full" /></div>
            <label class="text-sm">Seats
              <input v-model="form.seats" type="number" min="1" max="10000" placeholder="The plan's own number" class="field mt-1" />
            </label>
            <p v-if="org.paying" class="text-xs text-amber-700 dark:text-amber-400">They pay through Stripe: changing the seats changes their bill.</p>
          </div>
        </section>
        <div class="flex items-center justify-end gap-3">
          <span v-if="dirty" class="text-xs text-ink-muted">Unsaved changes</span>
          <AppButton type="submit" :loading="saving" :disabled="!dirty || !form.name.trim()">Save</AppButton>
        </div>
      </form>

      <section :class="card" aria-label="Logo">
        <div>
          <h3 class="text-sm font-semibold">Logo</h3>
          <p class="mt-1 text-xs text-ink-muted">Shown to everyone there, at the top of the app. Their creator can change it too.</p>
        </div>
        <div class="flex items-center gap-3">
          <span v-if="org.logo_path" class="flex h-12 min-w-0 items-center rounded-lg border border-line bg-paper px-3">
            <img :src="logoUrl(org.logo_path)" :alt="`${org.name} logo`" class="max-h-9 max-w-[180px] object-contain" />
          </span>
          <span v-else class="text-sm text-ink-muted">None yet</span>
          <AppButton variant="secondary" size="sm" class="ml-auto" @click="editingLogo = true">{{ org.logo_path ? "Change logo" : "Add logo" }}</AppButton>
        </div>
      </section>
      <LogoDialog :open="editingLogo" :org-id="org.id" :light="org.logo_path" :dark="org.logo_dark_path" @close="editingLogo = false" @saved="logoSaved" />

      <section class="rounded-xl border border-red-500/40" aria-label="Danger zone">
        <div class="flex items-center gap-4 p-5">
          <div class="min-w-0 flex-1">
            <h3 class="text-sm font-semibold">{{ org.suspended_at ? "Suspended" : "Suspend" }}</h3>
            <p class="mt-1 text-xs text-ink-muted">Stops everyone there from shouting. They can still sign in and read, and still reach you.</p>
          </div>
          <AppButton v-if="org.suspended_at" variant="secondary" size="sm" :loading="saving" @click="suspend(false)">Lift the suspension</AppButton>
          <AppButton v-else variant="secondary" size="sm" @click="suspending = true">Suspend</AppButton>
        </div>
        <div class="flex items-center gap-4 border-t border-red-500/40 p-5">
          <div class="min-w-0 flex-1">
            <h3 class="text-sm font-semibold text-red-600 dark:text-red-400">Delete</h3>
            <p class="mt-1 text-xs text-ink-muted">{{ org.has_developer ? "A developer account is in this organization, so it can't be deleted."
              : "Cancels their subscription and removes every account, group, message and photo. It can't be undone." }}</p>
          </div>
          <AppButton v-if="!org.has_developer" variant="danger" size="sm" @click="startDelete">Delete…</AppButton>
        </div>
      </section>
    </div>

    <AppDialog :open="suspending" size="sm" title="Suspend organization" @close="suspending = false">
      <p class="text-sm">Stop shouting for <strong>{{ org.name }}</strong>?</p>
      <template #footer>
        <AppButton variant="ghost" @click="suspending = false">Cancel</AppButton>
        <AppButton variant="danger" :loading="saving" @click="suspend(true)">Suspend them</AppButton>
      </template>
    </AppDialog>

    <AppDialog :open="askDelete" title="Delete organization" @close="askDelete = false">
      <form class="text-sm" @submit.prevent="remove">
        <p>This can't be undone. Type <strong>{{ org.name }}</strong> to confirm.</p>
        <input v-model="confirmName" data-autofocus aria-label="Organization name, to confirm" class="field mt-3" />
        <p v-if="deleteError" role="alert" class="mt-2 text-red-600 dark:text-red-400">{{ deleteError }}</p>
      </form>
      <template #footer>
        <AppButton variant="ghost" @click="askDelete = false">Cancel</AppButton>
        <AppButton variant="danger" :loading="deleting" :disabled="confirmName !== org.name" @click="remove">Delete</AppButton>
      </template>
    </AppDialog>
  </div>
</template>
