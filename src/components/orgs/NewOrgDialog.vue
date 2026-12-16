<script setup lang="ts">
// A new organization, made by the developer without payment, with the sign-in for its creator.
import { computed, ref, watch } from "vue";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import AppSelect from "../ui/AppSelect.vue";
import SignInList from "../members/SignInList.vue";
import { devAdmin, type PlanOption } from "../../lib/devAdmin";
import { suggestUsernames, takenAmong } from "../../lib/members";

const props = defineProps<{ open: boolean; plans: PlanOption[] }>();
const emit = defineEmits<{ close: []; created: [] }>();

const planOptions = computed(() => props.plans.map((p) => ({ value: p.key, label: p.name })));
const draft = ref({ name: "", plan_key: "", seats: "" as number | "", full_name: "", username: "" });
const problem = ref("");
const creating = ref(false);
const made = ref<{ org: string; full_name: string; username: string; password: string } | null>(null); // the password is shown once

watch(() => props.open, (open) => {
  if (!open) return;
  draft.value = { name: "", plan_key: props.plans[0]?.key ?? "", seats: "", full_name: "", username: "" };
  problem.value = "";
  made.value = null;
});

// A username is suggested from the name, unless one has been typed.
async function suggest() {
  const name = draft.value.full_name.trim();
  if (!name || draft.value.username) return;
  const [first] = suggestUsernames([name], new Set());
  const taken = await takenAmong([first]);
  if (!draft.value.username) draft.value.username = suggestUsernames([name], taken)[0];
}
const ready = computed(() => !!(draft.value.name.trim() && draft.value.full_name.trim() && draft.value.username.trim()));
async function create() {
  if (creating.value || !ready.value) return;
  creating.value = true;
  problem.value = "";
  const { data, error } = await devAdmin<{ org_id: string; username: string; password: string }>(
    { action: "create", ...draft.value, seats: draft.value.seats === "" ? null : draft.value.seats });
  creating.value = false;
  if (error || !data) { problem.value = error ?? "Could not create it."; return; }
  made.value = { org: draft.value.name.trim(), full_name: draft.value.full_name.trim(), username: data.username, password: data.password };
  emit("created");
}
// Closing by accident must not lose a password that is shown only once.
function close(sure = false) {
  if (made.value && !sure) return;
  emit("close");
}
const heading = "text-xs font-semibold uppercase tracking-wide text-ink-muted";
</script>

<template>
  <AppDialog :open="open" :title="made ? `${made.org} is ready` : 'New organization'" :closable="!made" @close="close()">
    <div v-if="made" role="status">
      <p class="mb-3 text-sm">Give its creator this sign-in now. The password is not shown again.</p>
      <SignInList :rows="[made]" />
    </div>
    <form v-else class="grid gap-3" @submit.prevent="create">
      <p class="text-sm text-ink-muted">Free of charge: no payment is asked for.</p>
      <h3 :class="heading">Organization</h3>
      <label class="text-sm">Name<input v-model="draft.name" data-autofocus maxlength="60" aria-label="Organization name" class="field mt-1" /></label>
      <div class="grid grid-cols-2 gap-3">
        <div class="text-sm">Plan<AppSelect v-model="draft.plan_key" :options="planOptions" label="Plan" class="mt-1 w-full" /></div>
        <label class="text-sm">Seats<input v-model="draft.seats" type="number" min="1" max="10000" placeholder="Plan's own" class="field mt-1" /></label>
      </div>
      <h3 :class="heading" class="mt-1 border-t border-line pt-3">Creator</h3>
      <div class="grid grid-cols-2 gap-3">
        <label class="text-sm">Full name<input v-model="draft.full_name" maxlength="80" aria-label="Creator's full name" class="field mt-1" @change="suggest" /></label>
        <label class="text-sm">Username<input v-model="draft.username" maxlength="30" aria-label="Creator's username" autocapitalize="none" spellcheck="false" class="field mt-1" /></label>
      </div>
      <p v-if="problem" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ problem }}</p>
      <button type="submit" class="hidden" aria-hidden="true" tabindex="-1">Create</button>
    </form>
    <template #footer>
      <AppButton v-if="made" @click="close(true)">I've saved it</AppButton>
      <template v-else>
        <AppButton variant="ghost" @click="close()">Cancel</AppButton>
        <AppButton :loading="creating" :disabled="!ready" @click="create">Create</AppButton>
      </template>
    </template>
  </AppDialog>
</template>
