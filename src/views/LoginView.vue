<script setup lang="ts">
// The sign-in page: it fills the same window as the app. The green panel slides away when you get in
// (see .screen-* in style.css).
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Eye, EyeOff, LockKeyhole, Moon, Sun, TriangleAlert, User } from "lucide-vue-next";
import { REMEMBERED_EMAIL_KEY, loginEmail, supabase } from "../lib/supabase";
import { isDark, toggleAppearance } from "../lib/appearance";
import { canRemember, forgetPassword, rememberPassword, savedPassword } from "../lib/remember";
import HeaderNotice from "../components/HeaderNotice.vue";
import SignUpForm from "../components/SignUpForm.vue";
import { SIGN_UP_OPEN } from "../lib/signup";
import JoinForm from "../components/JoinForm.vue";
import VersionLine from "../components/VersionLine.vue";
import ShoutMark from "../components/ui/ShoutMark.vue";
import AuthButton from "../components/ui/AuthButton.vue";
import AuthCard from "../components/ui/AuthCard.vue";
import AuthField from "../components/ui/AuthField.vue";

// Only what matters before signing in: an update, or a problem reaching the server.
defineProps<{ notice: { text: string; tone: "message" | "busy" | "error"; action?: () => void } | null }>();

const email = ref(localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? ""); // a username, or an address typed in full
const returning = !!email.value; // someone has signed in on this computer before
const password = ref("");
const error = ref("");
const busy = ref(false);
const showPassword = ref(false);
const capsLock = ref(false);
watch([email, password], () => { error.value = ""; });

// "Remember me": the password Windows holds is filled in, and signing in is still a press of the button.
const remember = ref(false);
let filled = ""; // the password that was filled in, so it can be told from a typed one
onMounted(async () => {
  const saved = await savedPassword(email.value);
  if (!saved || password.value) return;
  filled = password.value = saved;
  remember.value = true;
});
// It belongs to that sign-in name only.
watch(email, () => { if (filled && password.value === filled) password.value = ""; });

// The line under the name takes turns. It stays on the first one when the computer asks for less motion.
const TAGLINES = ["Messages you can't ignore", "Be heard, not just sent", "Impossible to miss", "Urgent messages that actually get seen"];
const tagline = ref(0);
let taglineTimer: number | undefined;
onMounted(() => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  taglineTimer = window.setInterval(() => { tagline.value = (tagline.value + 1) % TAGLINES.length; }, 3500);
});
onUnmounted(() => window.clearInterval(taglineTimer));

// The same page also signs up a new organization, and lets people join one with an invite code.
const view = ref<"signin" | "signup" | "join">("signin");
const arrived = () => { if (view.value === "signin") void nextTick(focusFirst); }; // back at sign-in, ready to type
// Joined, but not signed in by itself: the username is filled in, ready for the password.
const joined = ref(false);
function ready(username: string) {
  email.value = username;
  password.value = "";
  joined.value = true;
  view.value = "signin";
}

// Start typing straight away: at the password when the email is already filled in.
const emailInput = ref<InstanceType<typeof AuthField> | null>(null);
const passwordInput = ref<InstanceType<typeof AuthField> | null>(null);
const focusFirst = () => (email.value ? passwordInput : emailInput).value?.focus();
// The page is drawn while the window is still hidden, so take the cursor again when the window gets it.
const refocus = () => { if (document.activeElement === document.body) focusFirst(); };
onMounted(() => { focusFirst(); window.addEventListener("focus", refocus); });
onUnmounted(() => window.removeEventListener("focus", refocus));

// Read from what happens in the password box. Autofill sends key events that can't say.
function checkCapsLock(e: KeyboardEvent | MouseEvent) {
  capsLock.value = e.getModifierState?.("CapsLock") ?? false;
}

// Plain words for the errors people actually hit.
function explain(message: string, status?: number) {
  if (/invalid login credentials/i.test(message)) return "Wrong username or password.";
  if (/banned/i.test(message)) return "This account has been deactivated. Ask your administrator.";
  if (status === 0 || /failed to fetch/i.test(message)) return "Can't reach the server. Check your connection.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  return message;
}

async function login() {
  joined.value = false;
  busy.value = true;
  error.value = "";
  showPassword.value = false;
  const { error: e } = await supabase.auth.signInWithPassword({
    email: loginEmail(email.value),
    password: password.value,
  });
  if (!e) {
    // Only after a successful sign-in: the next visit is pre-filled with exactly what was typed. Cutting an
    // address short would sign in as someone else (lib/supabase loginEmail).
    const username = email.value.trim();
    localStorage.setItem(REMEMBERED_EMAIL_KEY, username);
    void (remember.value ? rememberPassword(username, password.value) : forgetPassword());
    return; // the button stays busy until the app has taken this page's place
  }
  busy.value = false;
  // A saved password that no longer works is thrown away.
  if (filled && password.value === filled && /invalid login credentials/i.test(e.message)) {
    filled = password.value = "";
    remember.value = false;
    void forgetPassword();
    await nextTick(); // emptying the box clears the message
  }
  error.value = explain(e.message, e.status);
  // Ready to type it again.
  await nextTick();
  passwordInput.value?.select();
}
</script>

<template>
  <div class="login-screen relative flex min-h-0 flex-1">
    <aside class="login-brand panel-texture relative flex overflow-hidden w-[42%] shrink-0 flex-col items-center justify-center gap-3 bg-brand-panel px-8 text-center text-white max-[719px]:hidden">
      <!-- Keyed by the tagline: the megaphone shouts each new one, and sound waves leave the horn. -->
      <div :key="tagline" class="relative mb-2">
        <ShoutMark class="shout-mark h-32 w-32 drop-shadow-lg" />
        <!-- The logo's own viewBox (brand/shout-icon.svg), centred on the mouth of the horn. -->
        <svg class="shout-waves pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="57 60 404 404" aria-hidden="true">
          <g transform="translate(328 219) rotate(-13)">
            <!-- A crescent, not a line: two arcs that meet in a point at each end. -->
            <path v-for="i in 3" :key="i" d="M169-98A195 195 0 0 1 169 98A330 330 0 0 0 169-98Z" />
          </g>
        </svg>
      </div>
      <p class="text-4xl font-bold leading-tight">Shout</p>
      <!-- Room for two lines, so that the logo stays put when a long one wraps. -->
      <div class="h-12">
        <Transition name="tagline" mode="out-in">
          <p :key="tagline" class="text-balance text-base">{{ TAGLINES[tagline] }}</p>
        </Transition>
      </div>
      <VersionLine class="absolute inset-x-0 bottom-3 text-white/90!" />
    </aside>

    <div class="login-side mesh-field relative flex min-w-0 flex-1 flex-col">
      <div class="mesh" aria-hidden="true" />
      <!-- The rows above and below the card are equal, so it sits in the middle of the window. A card too
           tall for that takes the room underneath, never the top bar's. -->
      <div class="grid min-h-0 flex-1 grid-rows-[minmax(3.5rem,1fr)_auto_1fr] overflow-y-auto">
      <div class="flex min-h-14 items-center gap-2 self-start px-3">
        <div class="min-w-0 flex-1 [&_.notice-strip]:rounded-lg [&_.notice-strip]:border [&_.notice-strip]:border-line"><HeaderNotice :notice="notice" strip /></div>
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-ink-muted shadow-sm hover:text-ink"
          :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'" aria-label="Dark mode" :aria-pressed="isDark"
          @click="toggleAppearance($event.currentTarget as Element)">
          <component :is="isDark ? Sun : Moon" :key="String(isDark)" class="mode-icon h-4 w-4" />
        </button>
      </div>

      <div class="flex px-8 py-3">
        <AuthCard>
        <!-- One fades out, then the other fades in; the one leaving can no longer be used. -->
        <Transition name="card-fade" mode="out-in" @before-leave="(el) => ((el as HTMLElement).inert = true)" @enter="arrived">
        <SignUpForm v-if="view === 'signup'" @back="view = 'signin'" />
        <JoinForm v-else-if="view === 'join'" @back="view = 'signin'" @done="ready" />
        <form v-else class="space-y-3 px-6 py-5" @submit.prevent="login">
          <ShoutMark class="mx-auto h-12 w-12 min-[720px]:hidden" />
          <div class="pb-1 max-[719px]:text-center">
            <h1 class="text-2xl font-semibold leading-tight">{{ returning ? "Welcome back" : "Welcome to Shout" }}</h1>
            <p class="mt-1 text-sm text-ink-muted">Sign in to continue</p>
          </div>
          <AuthField id="signin-username" ref="emailInput" v-model="email" label="Username" aria-label="Username" :icon="User"
            type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required />
          <AuthField id="signin-password" ref="passwordInput" v-model="password" label="Password" aria-label="Password" :icon="LockKeyhole"
            hint="Forgot your password? Ask your administrator."
            :type="showPassword ? 'text' : 'password'" autocomplete="current-password" spellcheck="false" required
            @blur="capsLock = false" @keydown="checkCapsLock" @keyup="checkCapsLock" @mousedown="checkCapsLock">
            <template #trailing>
              <button type="button" class="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-slate-900"
                :aria-label="showPassword ? 'Hide password' : 'Show password'" :title="showPassword ? 'Hide password' : 'Show password'"
                @click="showPassword = !showPassword">
                <component :is="showPassword ? EyeOff : Eye" class="h-4 w-4" />
              </button>
            </template>
          </AuthField>
          <p v-if="capsLock" class="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" data-caps>
            <TriangleAlert class="h-3.5 w-3.5 shrink-0" />Caps Lock is on
          </p>
          <label v-if="canRemember" class="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input v-model="remember" type="checkbox" class="h-4 w-4 accent-emerald-600" /> Remember me on this computer
          </label>
          <p v-if="joined && !error" role="status" class="text-sm font-medium text-emerald-700 dark:text-emerald-400">Your account is ready. Sign in.</p>
          <p v-if="error" role="alert" class="text-sm text-red-700 dark:text-red-400">{{ error }}</p>
          <AuthButton :loading="busy">{{ busy ? "Signing in…" : "Sign in" }}</AuthButton>
          <p class="flex flex-wrap items-center justify-center gap-x-2 border-t border-line pt-3 text-xs text-ink-muted">
            <button type="button" class="font-semibold text-emerald-700 hover:underline dark:text-emerald-400" @click="view = 'join'">Join with a code</button>
            <template v-if="SIGN_UP_OPEN">
              <span aria-hidden="true">·</span>
              <button type="button" class="font-semibold text-emerald-700 hover:underline dark:text-emerald-400" @click="view = 'signup'">Create an organization</button>
            </template>
          </p>
        </form>
        </Transition>
        </AuthCard>
      </div>

      <VersionLine class="self-end pb-3 min-[720px]:hidden" />
      </div>
    </div>
  </div>
</template>
