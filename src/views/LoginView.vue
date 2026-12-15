<script setup lang="ts">
// The sign-in page: it fills the same window as the app. The green panel slides away when you get in
// (see .screen-* in style.css).
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Eye, EyeOff, Moon, Sun, TriangleAlert } from "lucide-vue-next";
import { REMEMBERED_EMAIL_KEY, loginEmail, supabase, usernameOf } from "../lib/supabase";
import { isDark, toggleAppearance } from "../lib/appearance";
import HeaderNotice from "../components/HeaderNotice.vue";
import VersionLine from "../components/VersionLine.vue";
import ShoutMark from "../components/ui/ShoutMark.vue";

// Only what matters before signing in: an update, or a problem reaching the server.
defineProps<{ notice: { text: string; tone: "message" | "busy" | "error"; action?: () => void } | null }>();

const email = ref(usernameOf(localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "")); // holds the username
const returning = !!email.value; // someone has signed in on this computer before
const password = ref("");
const error = ref("");
const busy = ref(false);
const showPassword = ref(false);
const capsLock = ref(false);
watch([email, password], () => { error.value = ""; });

// Start typing straight away: at the password when the email is already filled in.
const emailInput = ref<HTMLInputElement | null>(null);
const passwordInput = ref<HTMLInputElement | null>(null);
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
  busy.value = true;
  error.value = "";
  showPassword.value = false;
  const { error: e } = await supabase.auth.signInWithPassword({
    email: loginEmail(email.value),
    password: password.value,
  });
  if (!e) {
    // Save the username only after a successful sign-in, to pre-fill the form next time.
    localStorage.setItem(REMEMBERED_EMAIL_KEY, usernameOf(email.value.trim().toLowerCase()));
    return; // the button stays busy until the app has taken this page's place
  }
  busy.value = false;
  error.value = explain(e.message, e.status);
  // Ready to type it again.
  await nextTick();
  passwordInput.value?.select();
}
</script>

<template>
  <div class="login-screen relative flex min-h-0 flex-1">
    <aside class="login-brand panel-texture relative flex overflow-hidden w-[42%] shrink-0 flex-col items-center justify-center gap-3 bg-brand-panel px-8 text-center text-white max-[719px]:hidden">
      <ShoutMark class="mb-2 h-32 w-32 drop-shadow-lg" />
      <p class="text-4xl font-bold leading-tight">Shout</p>
      <p class="text-base">Reach people instantly</p>
      <VersionLine class="absolute inset-x-0 bottom-3 text-white/90!" />
    </aside>

    <div class="login-side wallpaper relative flex min-w-0 flex-1 flex-col">
      <div class="flex min-h-14 items-center gap-2 px-3">
        <div class="min-w-0 flex-1 [&_.notice-strip]:rounded-lg [&_.notice-strip]:border [&_.notice-strip]:border-line"><HeaderNotice :notice="notice" strip /></div>
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-ink-muted shadow-sm hover:text-ink"
          :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'" aria-label="Dark mode" :aria-pressed="isDark"
          @click="toggleAppearance($event.currentTarget as Element)">
          <component :is="isDark ? Sun : Moon" :key="String(isDark)" class="mode-icon h-4 w-4" />
        </button>
      </div>

      <div class="flex min-h-0 flex-1 overflow-y-auto px-8 py-3 [@media(min-height:620px)]:pb-14">
        <!-- A card shaped like one of the app's bubbles, its tail toward the logo. -->
        <form class="relative m-auto w-full max-w-[360px] space-y-3 rounded-2xl bg-surface p-7 shadow-lg min-[720px]:rounded-tl-none min-[720px]:shadow-xl" @submit.prevent="login">
          <span aria-hidden="true" class="absolute -left-3 top-0 h-4 w-[calc(0.75rem+1px)] bg-surface [clip-path:polygon(0_0,100%_0,100%_100%)] max-[719px]:hidden" />
          <ShoutMark class="mx-auto h-16 w-16 min-[720px]:hidden" />
          <div class="pb-2 max-[719px]:text-center">
            <h1 class="text-2xl font-semibold leading-tight">{{ returning ? "Welcome back" : "Welcome to Shout" }}</h1>
            <p class="mt-1 text-sm text-ink-muted">Sign in to continue</p>
          </div>
          <input ref="emailInput" v-model="email" type="text" placeholder="Username" aria-label="Username" autocomplete="username" autocapitalize="none" spellcheck="false" required
            class="w-full rounded-lg bg-slate-100 px-3 py-2.5 text-sm placeholder:text-slate-500 focus:bg-surface focus:outline-none focus:ring-1 focus:ring-emerald-500" />
          <div class="relative">
            <input ref="passwordInput" v-model="password" :type="showPassword ? 'text' : 'password'" placeholder="Password"
              aria-label="Password" autocomplete="current-password" required spellcheck="false"
              class="w-full rounded-lg bg-slate-100 py-2.5 pl-3 pr-11 text-sm placeholder:text-slate-500 focus:bg-surface focus:outline-none focus:ring-1 focus:ring-emerald-500"
              @blur="capsLock = false"
              @keydown="checkCapsLock" @keyup="checkCapsLock" @mousedown="checkCapsLock" />
            <button type="button" class="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:text-slate-900"
              :aria-label="showPassword ? 'Hide password' : 'Show password'" :title="showPassword ? 'Hide password' : 'Show password'"
              @click="showPassword = !showPassword">
              <component :is="showPassword ? EyeOff : Eye" class="h-4 w-4" />
            </button>
          </div>
          <p v-if="capsLock" class="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" data-caps>
            <TriangleAlert class="h-3.5 w-3.5 shrink-0" />Caps Lock is on
          </p>
          <p v-if="error" role="alert" class="text-sm text-red-700 dark:text-red-400">{{ error }}</p>
          <button :disabled="busy" :aria-busy="busy || undefined"
            class="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-600 py-2.5 text-sm font-semibold text-on-accent shadow-sm transition hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50">
            <span v-if="busy" class="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
            {{ busy ? "Signing in…" : "Sign in" }}
          </button>
          <p class="pt-2 text-center text-xs text-ink-muted">Forgot your password? Ask your administrator.</p>
        </form>
      </div>

      <VersionLine class="pb-3 min-[720px]:hidden" />
    </div>
  </div>
</template>
