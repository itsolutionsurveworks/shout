<script setup lang="ts">
// "Join with a code", on the sign-in page: the code the creator sent, then your own login. The account is
// made by the join-org function, and you are signed straight in.
import { nextTick, onMounted, reactive, ref, watch } from "vue";
import { Eye, EyeOff, IdCard, KeyRound, LockKeyhole, User } from "lucide-vue-next";
import { REMEMBERED_EMAIL_KEY, loginEmail, supabase } from "../lib/supabase";
import { checkCode, checkJoin, codeOf, joinOrg, type Join, type JoinField } from "../lib/join";
import { suggestUsernames } from "../lib/members";
import { fadeTo } from "../lib/fade";
import AuthButton from "./ui/AuthButton.vue";
import AuthField from "./ui/AuthField.vue";
import AuthSteps from "./ui/AuthSteps.vue";

// done: the account is made but signing in did not work, so the sign-in form takes over.
const emit = defineEmits<{ back: []; done: [username: string] }>();

const STEPS = ["Code", "Your login"];
const step = ref<1 | 2>(1);
const form = reactive<Join>({ code: "", full_name: "", username: "", password: "" });
const orgName = ref("");
const errors = ref<Partial<Record<JoinField, string>>>({});
const problem = ref("");
const busy = ref(false);
const showPassword = ref(false);
const root = ref<HTMLElement | null>(null);

const focusOn = (selector: string) => root.value?.querySelector<HTMLInputElement>(selector)?.focus();
const focusStep = () => focusOn(step.value === 1 ? "#join-code" : "#join-full_name");
onMounted(focusStep);

async function goTo(n: 1 | 2) {
  if (step.value !== n) await fadeTo(root.value!, () => { step.value = n; });
  else await nextTick();
}
// Shows what is wrong, on the step where it is, with the cursor in the first such box.
async function refuse(found: Partial<Record<JoinField, string>>) {
  errors.value = found;
  await goTo(found.code ? 1 : 2);
  focusOn('[aria-invalid="true"]');
}
const failed = (res: { error?: string; field?: JoinField }) => {
  if (res.field) return refuse({ [res.field]: res.error });
  problem.value = res.error ?? "";
};

// The username follows the name until they write their own.
const ownUsername = ref(false);
watch(() => form.full_name, (name) => {
  if (!ownUsername.value) form.username = name.trim().length < 2 ? "" : suggestUsernames([name], new Set())[0];
});

async function submit() {
  if (busy.value) return;
  problem.value = "";
  form.full_name = form.full_name.trim();
  form.username = form.username.trim().toLowerCase();

  if (step.value === 1) {
    if (codeOf(form.code).length !== 8) return refuse({ code: "Enter the 8-character code." });
    errors.value = {};
    busy.value = true;
    const res = await checkCode(codeOf(form.code));
    busy.value = false;
    if (!res.data) return failed(res);
    orgName.value = res.data.org_name;
    await goTo(2);
    return focusStep();
  }

  const found = checkJoin(form);
  if (Object.keys(found).length) return refuse(found);
  errors.value = {};
  busy.value = true;
  showPassword.value = false;
  const res = await joinOrg({ ...form, code: codeOf(form.code) });
  if (!res.data) {
    busy.value = false;
    return failed(res);
  }
  const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(form.username), password: form.password });
  if (error) return emit("done", form.username);
  localStorage.setItem(REMEMBERED_EMAIL_KEY, form.username);
  // The button stays busy until the app has taken this page's place.
}

async function back() {
  if (step.value === 1) return emit("back");
  problem.value = "";
  errors.value = {};
  await goTo(1);
  focusStep();
}
</script>

<template>
  <div ref="root" class="join space-y-3 px-6 py-5">
    <AuthSteps :steps="STEPS" :current="step" />

    <form class="space-y-2" novalidate @submit.prevent="submit">
      <div>
        <h1 class="break-words text-2xl font-semibold leading-tight">{{ step === 1 ? "Join your team" : `Join ${orgName}` }}</h1>
        <p v-if="step === 1" class="mt-1 text-sm text-ink-muted">Enter the code your admin sent.</p>
      </div>

      <div v-show="step === 1">
        <AuthField id="join-code" v-model="form.code" label="Invite code" :icon="KeyRound" :error="errors.code" error-name="code"
          class="font-mono uppercase tracking-widest" type="text" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" />
      </div>

      <div v-show="step === 2" class="space-y-2">
        <AuthField id="join-full_name" v-model="form.full_name" label="Your full name" :icon="IdCard" :error="errors.full_name" error-name="full_name"
          type="text" maxlength="80" autocomplete="name" spellcheck="false" />
        <AuthField id="join-username" v-model="form.username" label="Username to sign in with" :icon="User" :error="errors.username" error-name="username"
          type="text" maxlength="30" autocomplete="username" autocapitalize="none" spellcheck="false" @input="ownUsername = !!form.username" />
        <AuthField id="join-password" v-model="form.password" label="Your password" :icon="LockKeyhole" :error="errors.password" error-name="password"
          hint="At least 8 characters." :met="form.password.length >= 8"
          :type="showPassword ? 'text' : 'password'" autocomplete="new-password" spellcheck="false">
          <template #trailing>
            <button type="button" class="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-slate-900"
              :aria-label="showPassword ? 'Hide password' : 'Show password'" :title="showPassword ? 'Hide password' : 'Show password'"
              @click="showPassword = !showPassword">
              <component :is="showPassword ? EyeOff : Eye" class="h-4 w-4" />
            </button>
          </template>
        </AuthField>
      </div>

      <p v-if="problem" role="alert" class="text-sm text-red-700 dark:text-red-400">{{ problem }}</p>
      <div class="flex gap-2 pt-1">
        <button type="button" class="shrink-0 rounded-full border border-line px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          :title="step === 1 ? 'Back to sign in' : 'Back to the code'" :disabled="busy" @click="back">Back</button>
        <AuthButton :loading="busy">{{ busy ? "One moment…" : step === 1 ? "Continue" : "Join" }}</AuthButton>
      </div>
    </form>
  </div>
</template>
