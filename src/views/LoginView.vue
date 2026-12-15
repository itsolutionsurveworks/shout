<script setup lang="ts">
// The sign-in page: it fills the same window as the app. The green panel slides away when you get in
// (see .screen-* in style.css).
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Eye, EyeOff, Moon, Sun, TriangleAlert } from "lucide-vue-next";
import { REMEMBERED_EMAIL_KEY, supabase } from "../lib/supabase";
import { isDark, toggleAppearance } from "../lib/appearance";
import HeaderNotice from "../components/HeaderNotice.vue";
import VersionLine from "../components/VersionLine.vue";
import MegaphoneIcon from "../components/ui/MegaphoneIcon.vue";
import ShoutTexture from "../components/ui/ShoutTexture.vue";

// Only what matters before signing in: an update, or a problem reaching the server.
defineProps<{ notice: { text: string; tone: "message" | "busy" | "error"; action?: () => void } | null }>();

const email = ref(localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "");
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
  if (/invalid login credentials/i.test(message)) return "Wrong email or password.";
  if (status === 0 || /failed to fetch/i.test(message)) return "Can't reach the server. Check your connection.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  return message;
}

async function login() {
  busy.value = true;
  error.value = "";
  showPassword.value = false;
  const { error: e } = await supabase.auth.signInWithPassword({
    email: email.value,
    password: password.value,
  });
  if (!e) {
    // Save the email only after a successful sign-in, to pre-fill the form next time.
    localStorage.setItem(REMEMBERED_EMAIL_KEY, email.value);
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
    <aside class="login-brand relative isolate overflow-hidden flex w-[42%] shrink-0 flex-col items-center justify-center gap-3 bg-brand-bar px-8 text-center text-white max-[719px]:hidden">
      <ShoutTexture />
      <span class="relative mb-2 flex h-32 w-32 items-center justify-center rounded-full bg-white/20">
        <!-- Sound waves to each side, clear of the words below. -->
        <svg class="pointer-events-none absolute left-1/2 top-1/2 h-[200px] w-[360px] -translate-x-1/2 -translate-y-1/2" viewBox="-180 -100 360 200"
          fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
          <path d="M69-54a88 88 0 0 1 0 108M-69-54a88 88 0 0 0 0 108" opacity="0.4" />
          <path d="M93-73a118 118 0 0 1 0 146M-93-73a118 118 0 0 0 0 146" opacity="0.24" />
          <path d="M117-91a148 148 0 0 1 0 182M-117-91a148 148 0 0 0 0 182" opacity="0.12" />
        </svg>
        <MegaphoneIcon class="h-20 w-20" />
      </span>
      <p class="text-4xl font-bold leading-tight">Shout</p>
      <p class="text-base">Reach people instantly</p>
      <VersionLine class="absolute inset-x-0 bottom-3 text-white/90!" />
    </aside>

    <div class="login-side relative flex min-w-0 flex-1 flex-col bg-surface">
      <div class="flex min-h-14 items-center gap-2 px-3">
        <div class="min-w-0 flex-1 [&_.notice-strip]:rounded-lg [&_.notice-strip]:border [&_.notice-strip]:border-line"><HeaderNotice :notice="notice" strip /></div>
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-slate-100"
          :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'" aria-label="Dark mode" :aria-pressed="isDark"
          @click="toggleAppearance($event.currentTarget as Element)">
          <component :is="isDark ? Sun : Moon" :key="String(isDark)" class="mode-icon h-4 w-4" />
        </button>
      </div>

      <div class="flex min-h-0 flex-1 overflow-y-auto px-6">
        <form class="m-auto w-full max-w-[320px] space-y-3 pb-14" @submit.prevent="login">
          <h1 class="pb-2 text-2xl font-semibold leading-tight">Sign in</h1>
          <input ref="emailInput" v-model="email" type="email" placeholder="Email" aria-label="Email" autocomplete="username" required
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
            class="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-600 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50">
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
