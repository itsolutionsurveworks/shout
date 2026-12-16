<script setup lang="ts">
// "Create your organization", on the sign-in page. The form opens Stripe's payment page in the browser,
// then waits here and signs the new creator in once the payment has set the account up.
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from "vue";
import { Building2, Eye, EyeOff, IdCard, LockKeyhole, Mail, Minus, Plus, User } from "lucide-vue-next";
import { REMEMBERED_EMAIL_KEY, loginEmail, supabase } from "../lib/supabase";
import { MAX_SEATS, MIN_SEATS, checkSignUp, forgetPendingSignUp, startCheckout, type SignUp, type SignUpField } from "../lib/signup";
import { openInBrowser } from "../lib/browser";
import AppButton from "./ui/AppButton.vue";
import AuthButton from "./ui/AuthButton.vue";
import AuthField from "./ui/AuthField.vue";
import AuthSteps from "./ui/AuthSteps.vue";
import { fadeTo } from "../lib/fade";

const emit = defineEmits<{ back: [] }>();

const form = reactive<SignUp>({ org_name: "", full_name: "", username: "", password: "", seats: 10, billing_email: "" });
const errors = ref<Partial<Record<SignUpField, string>>>({});
const problem = ref("");
const busy = ref(false);
const showPassword = ref(false);
const root = ref<HTMLElement | null>(null);

// ---- The steps ----
// The organization, then the creator's own sign-in. Paying is the third: the screen that waits.
const STEPS = ["Organization", "Account", "Pay"];
const STEP_OF: Record<SignUpField, 1 | 2> = { org_name: 1, seats: 1, full_name: 2, billing_email: 2, username: 2, password: 2 };
const step = ref<1 | 2>(1);
const url = ref(""); // set once Stripe has given us a payment page: the screen then waits
const current = computed(() => (url.value ? 3 : step.value));

const focusOn = (selector: string) => root.value?.querySelector<HTMLInputElement>(selector)?.focus();
const focusStep = () => focusOn(step.value === 1 ? "#signup-org_name" : "#signup-full_name");
onMounted(focusStep);

const fade = (change: () => void) => fadeTo(root.value!, change);
async function goTo(n: 1 | 2) {
  if (step.value !== n) await fade(() => { step.value = n; });
  else await nextTick();
}

// Shows what is wrong, on the step where it is, with the cursor in the first such box.
async function refuse(found: Partial<Record<SignUpField, string>>) {
  errors.value = found;
  const names = Object.keys(found) as SignUpField[];
  await goTo(names.some((f) => STEP_OF[f] === 1) ? 1 : 2);
  focusOn('[aria-invalid="true"]');
}

function addSeats(by: number) {
  form.seats = Math.min(MAX_SEATS, Math.max(MIN_SEATS, (Math.round(Number(form.seats)) || MIN_SEATS) + by));
  delete errors.value.seats;
}

// ---- Sending the form ----
const opened = ref(true);

async function submit() {
  problem.value = "";
  form.org_name = form.org_name.trim();
  form.full_name = form.full_name.trim();
  form.username = form.username.trim().toLowerCase();
  form.billing_email = form.billing_email.trim();
  // Each step answers only for its own boxes.
  const found = Object.fromEntries(Object.entries(checkSignUp(form)).filter(([f]) => STEP_OF[f as SignUpField] <= step.value));
  if (Object.keys(found).length) return refuse(found);
  errors.value = {};
  if (step.value === 1) {
    await goTo(2);
    return focusStep();
  }

  busy.value = true;
  showPassword.value = false;
  const res = await startCheckout(form);
  busy.value = false;
  if (!res.url) {
    if (res.field) return refuse({ [res.field]: res.error });
    problem.value = res.error ?? "";
    return;
  }
  const page = res.url;
  await fade(() => { url.value = page; });
  startWaiting();
  opened.value = await openInBrowser(page);
}

async function back() {
  await goTo(1);
  focusStep();
}

// ---- Waiting for the payment ----
// The account appears only after the payment is confirmed, so signing in is simply tried now and then.
// Gently: Supabase limits sign-in attempts per network.
const EVERY = 20_000;
const CLOSEST = 10_000;
const GIVE_UP = 10 * 60_000; // after this only the button tries
const auto = ref(false);
const checking = ref(false);
const answer = ref(""); // what the button found
let timer: ReturnType<typeof setInterval> | undefined;
let lastTry = 0;
let since = 0;

const onFocus = () => void signIn(false);
function startWaiting() {
  stopWaiting();
  answer.value = "";
  auto.value = true;
  since = lastTry = Date.now();
  timer = setInterval(() => {
    if (Date.now() - since > GIVE_UP) stopWaiting();
    else void signIn(false);
  }, EVERY);
  window.addEventListener("focus", onFocus);
}
function stopWaiting() {
  clearInterval(timer);
  window.removeEventListener("focus", onFocus);
  auto.value = false;
}
onUnmounted(stopWaiting);

async function signIn(asked: boolean) {
  if (checking.value || (!asked && Date.now() - lastTry < CLOSEST)) return;
  checking.value = true;
  answer.value = "";
  lastTry = Date.now();
  const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(form.username), password: form.password });
  if (!error) {
    stopWaiting();
    forgetPendingSignUp();
    localStorage.setItem(REMEMBERED_EMAIL_KEY, form.username);
    return; // the button stays busy until the app has taken this page's place
  }
  checking.value = false;
  if (error.status === 429) lastTry = Date.now() + 60_000; // leave it alone for a while
  if (!asked) return;
  answer.value = error.status === 429 ? "Too many attempts. Wait a minute and try again."
    : error.status === 0 || /failed to fetch/i.test(error.message) ? "Can't reach the server. Check your connection."
    : "Your payment is not confirmed yet. If you have paid, wait a few seconds and try again.";
}

const copied = ref(false);
async function copyLink() {
  try { await navigator.clipboard.writeText(url.value); copied.value = true; setTimeout(() => (copied.value = false), 2000); } catch { opened.value = false; /* shows the address to select */ }
}
async function reopen() {
  opened.value = await openInBrowser(url.value);
}
function changeDetails() {
  stopWaiting();
  void fade(() => { url.value = ""; });
}

const stepButton = "flex h-9 w-9 shrink-0 items-center justify-center text-slate-500 hover:text-slate-900 disabled:opacity-40";
</script>

<template>
  <div ref="root" class="signup space-y-3 px-6 py-5">
    <AuthSteps :steps="STEPS" :current="current" />

    <form v-if="!url" class="space-y-2" novalidate @submit.prevent="submit">
      <div>
        <h1 class="text-2xl font-semibold leading-tight">{{ step === 1 ? "Create your organization" : "Your own sign-in" }}</h1>
        <p v-if="step === 1" class="mt-1 text-sm text-ink-muted">You see the price before you pay.</p>
      </div>

      <div v-show="step === 1" class="space-y-2">
        <AuthField id="signup-org_name" v-model="form.org_name" label="Organization name" :icon="Building2" :error="errors.org_name" error-name="org_name"
          type="text" maxlength="80" autocomplete="organization" spellcheck="false" />
        <AuthField id="signup-seats" v-model="form.seats" label="People (seats)" :error="errors.seats" error-name="seats"
          :hint="`${MIN_SEATS} to ${MAX_SEATS}. You can change this later.`"
          type="number" inputmode="numeric" :min="MIN_SEATS" :max="MAX_SEATS" class="seats text-center">
          <template #leading>
            <button type="button" :class="stepButton" aria-label="Fewer people" :disabled="Number(form.seats) <= MIN_SEATS" @click="addSeats(-1)"><Minus class="h-4 w-4" /></button>
          </template>
          <template #trailing>
            <button type="button" :class="stepButton" aria-label="More people" :disabled="Number(form.seats) >= MAX_SEATS" @click="addSeats(1)"><Plus class="h-4 w-4" /></button>
          </template>
        </AuthField>
      </div>

      <div v-show="step === 2" class="space-y-2">
        <AuthField id="signup-full_name" v-model="form.full_name" label="Your full name" :icon="IdCard" :error="errors.full_name" error-name="full_name"
          type="text" maxlength="80" autocomplete="name" spellcheck="false" />
        <AuthField id="signup-billing_email" v-model="form.billing_email" label="Email for receipts" :icon="Mail" :error="errors.billing_email" error-name="billing_email"
          type="email" autocomplete="email" spellcheck="false" />
        <AuthField id="signup-username" v-model="form.username" label="Username to sign in with" :icon="User" :error="errors.username" error-name="username"
          type="text" maxlength="30" autocomplete="username" autocapitalize="none" spellcheck="false" />
        <AuthField id="signup-password" v-model="form.password" label="Your password" :icon="LockKeyhole" :error="errors.password" error-name="password"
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
          :title="step === 1 ? 'Back to sign in' : 'Back to the organization'" @click="step === 1 ? emit('back') : back()">Back</button>
        <AuthButton :loading="busy">{{ busy ? "One moment…" : step === 1 ? "Continue" : "Continue to payment" }}</AuthButton>
      </div>
    </form>

    <div v-else class="space-y-3 text-center" data-waiting>
      <h1 class="text-2xl font-semibold leading-tight">Finish paying in your browser</h1>
      <p class="text-sm text-ink-muted">Pay on the Stripe page. Shout signs you in as <strong class="text-ink">{{ form.username }}</strong> once the payment is confirmed.</p>
      <p v-if="!opened" role="alert" class="text-sm text-red-700 dark:text-red-400">Your browser did not open. Copy this address into it.</p>
      <input v-if="!opened" :value="url" readonly aria-label="Payment address" class="w-full rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-sm" @focus="($event.target as HTMLInputElement).select()" />
      <p class="flex items-center justify-center gap-2 text-xs text-ink-muted" role="status">
        <span v-if="auto" class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-600/20 border-t-emerald-600" aria-hidden="true" />
        {{ auto ? "Waiting for your payment…" : "Paid already? Press the button below." }}
      </p>
      <p v-if="answer" role="alert" class="text-sm text-red-700 dark:text-red-400">{{ answer }}</p>
      <AuthButton type="button" :loading="checking" @click="signIn(true)">I've paid, sign me in</AuthButton>
      <div class="flex flex-wrap items-center justify-center gap-2 border-t border-line pt-3">
        <AppButton variant="secondary" size="sm" @click="reopen">Open payment page again</AppButton>
        <AppButton variant="secondary" size="sm" @click="copyLink">{{ copied ? "Copied" : "Copy link" }}</AppButton>
        <AppButton variant="ghost" size="sm" @click="changeDetails">Change details</AppButton>
      </div>
    </div>
  </div>
</template>
