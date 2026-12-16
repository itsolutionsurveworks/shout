<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { isAdminRole, supabase, type HeaderMessage, type Profile } from "./lib/supabase";
import { live } from "./lib/live";
import { forgetResources } from "./lib/resource";
import { forgetAuditLog } from "./lib/auditLog";
import { forgetGifs } from "./lib/media";
import { onlineIds, startPresence, stopPresence } from "./lib/presence";
import { startDirectory, stopDirectory } from "./lib/directory";
import { room, org, startOrgLive, stopOrgLive } from "./lib/org";
import { checkForUpdates, checkIfStale, installUpdate, startUpdateChecks, stopUpdateChecks, updateActivity, updateNotice, updateWaiting } from "./lib/updater";
import { applyTheme, isThemeKey, THEMES, type ThemeKey } from "./lib/themes";
import { onRefresh, refreshAll, refreshedAt, refreshing, refreshState, refreshStep } from "./lib/refresh";
import { fitWindow, rememberWindowSize } from "./lib/windowSize";
import { cached, clearCache, isFresh, markFetched, MINUTES } from "./lib/cache";
import { onActive } from "./lib/active";
import { useEscape } from "./lib/dismiss";
import LoginView from "./views/LoginView.vue";
import SenderView from "./views/SenderView.vue";
import ReceiverView from "./views/ReceiverView.vue";
import AdminView from "./views/AdminView.vue";
import NotificationModal from "./views/NotificationModal.vue";
import ProfileModal from "./views/ProfileModal.vue";
import UserAvatar from "./components/UserAvatar.vue";
import WhatsNew from "./components/WhatsNew.vue";
import VersionLine from "./components/VersionLine.vue";
import HeaderNotice from "./components/HeaderNotice.vue";
import HeaderLogo from "./components/HeaderLogo.vue";
import MegaphoneIcon from "./components/ui/MegaphoneIcon.vue";
import FeatureRequestDialog from "./components/FeatureRequestDialog.vue";
import SupportDialog from "./components/SupportDialog.vue";
import { chatRequest, forgetOutside, loadSupport, supportCards } from "./lib/outside";
import { forgetAdding } from "./lib/members";
import AppButton from "./components/ui/AppButton.vue";
import { Check, ChevronDown, LifeBuoy, Lightbulb, LogOut, RotateCw, Settings, Sparkles, UserRoundPen, Users, Moon, Sun } from "lucide-vue-next";
import { isDark, toggleAppearance } from "./lib/appearance";

// The "alert" window is a small frameless popup that shows only the shout modal.
// It runs this same app, so it renders just NotificationModal instead of the dashboard.
const isAlertWindow = "__TAURI_INTERNALS__" in window && getCurrentWindow().label === "alert";
// The alert window is transparent so the popup's rounded corners show through.
if (isAlertWindow) document.documentElement.style.background = "transparent";

const me = ref<Profile | null>(null);
// Last known profile of the signed-in user. Used at startup to show the app before the network answers.
const cachedProfile = cached<Profile | null>("profile", null);
// Which screen comes first is decided from what is on this computer, before anything is drawn and without
// the network. No stored sign-in means the sign-in page, and a profile left behind must not flash the app
// before it.
const signedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
if (!signedIn) cachedProfile.value = null;
// The saved profile (cleared on sign-out) is shown at once. Confirming the session can take half a minute
// with no network, and nobody should stare at a spinner for that.
const me0 = cachedProfile.value;
if (me0) me.value = me0;
// Only a sign-in with nothing saved yet has to wait.
const loading = ref(signedIn && !me0);
const tab = ref<"people" | "admin">("people");
const showProfile = ref(false);
const menuOpen = ref(false);
useEscape(() => menuOpen.value, () => { menuOpen.value = false; });
// A stored session exists but the server could not be reached to load it.
const unreachable = ref(false);
// Why the app signed this person out by itself (deactivated or deleted), shown on the sign-in page.
const signedOutReason = ref("");
const reload = () => location.reload();
// Cached so the header message is still shown on launch while the fresh copy loads.
const headerMessage = cached<HeaderMessage | null>("header", null);

// Shared message shown in the top bar. Only developers can change it.
// Loaders return the error (if any) instead of throwing, so the refresh button can report failures.
async function loadHeaderMessage() {
  const { data, error } = await supabase.from("header_message").select("message, enabled").eq("id", 1).single();
  if (error) return error;
  headerMessage.value = (data as HeaderMessage | null) ?? null;
  markFetched("header");
  return null;
}

// An organization may have its own message (supabase/org_targets.sql): null is everyone's, "" shows none.
const shownHeader = computed<HeaderMessage | null>(() => {
  const own = org.value?.header_message;
  return own == null ? headerMessage.value : { message: own, enabled: own !== "" };
});

// The developer's message can be closed, and the company logo takes its spot. Closed stays closed on this
// computer (outside the data cache) until the text changes or the message is turned off.
const CLOSED_KEY = "oas-closed-message";
const closedMessage = ref(localStorage.getItem(CLOSED_KEY) ?? "");
const message = computed(() => (shownHeader.value?.enabled ? shownHeader.value.message : ""));
const messageClosed = computed(() => !!message.value && message.value === closedMessage.value);
function closeMessage() {
  closedMessage.value = message.value;
  localStorage.setItem(CLOSED_KEY, message.value);
}
function reopenMessage() {
  closedMessage.value = "";
  localStorage.removeItem(CLOSED_KEY);
}

// The top bar says something only when there is something to say, highest priority first:
// server unreachable > update downloading or installing > update failed > refresh failed > header message.
// A routine update check and a routine refresh show only as the spinning refresh button.
const notice = computed<{ text: string; tone: "message" | "busy" | "error"; action?: () => void; closable?: boolean } | null>(() => {
  if (unreachable.value) return { text: "Can't reach the server. Showing saved data.", tone: "error" };
  if (signedOutReason.value && !me.value) return { text: signedOutReason.value, tone: "error" };
  const activity = updateActivity.value;
  if (activity && !activity.startsWith("Checking")) return { text: activity, tone: "busy" };
  const update = updateNotice.value;
  if (update) return { text: update.text, tone: update.error ? "error" : "message" };
  const waiting = updateWaiting.value;
  if (waiting?.asks) return { text: "Update ready. Click to install, then choose Yes.", tone: "message", action: () => void installUpdate() };
  if (waiting) return { text: "Update ready. It installs when you're done.", tone: "message" };
  if (refreshState.value === "error") return { text: "Refresh failed. Try again.", tone: "error" };
  const plan = planNotice();
  if (plan) return plan;
  if (message.value && !messageClosed.value) return { text: message.value, tone: "message", closable: true };
  return null;
});
// Everyone in an organization hears about a plan problem, not only its admins.
function planNotice(): { text: string; tone: "error" } | null {
  const o = org.value;
  if (!o || me.value?.role === "developer") return null;
  if (o.suspended_at) return { text: "Your organization is suspended. Shouting is off.", tone: "error" };
  if (o.status === "canceled") return { text: "Your organization's plan was canceled. Shouting is off.", tone: "error" };
  if (room.value.shoutingBlocked) return { text: "Your organization's payment is overdue. Shouting is paused.", tone: "error" };
  if (o.status === "past_due") return { text: "Your organization's payment is overdue. Tell your administrator.", tone: "error" };
  return null;
}
// Turned off: the next time it is on, it shows. Only judged once the organization, which may have a message
// of its own, has arrived.
watch(shownHeader, (h) => {
  if (h && !h.enabled && me.value && (!me.value.org_id || org.value)) reopenMessage();
});
// The sign-in page has no use for the shared message, only for updates and problems.
const signInNotice = computed(() => (notice.value?.text === shownHeader.value?.message ? null : notice.value));

const timeFormat: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
const refreshTitle = computed(() => {
  if (refreshState.value === "fetching") return refreshStep.value || "Refreshing…";
  const at = refreshedAt.value?.toLocaleString([], timeFormat);
  return at ? `Refresh everything · last updated ${at}` : "Refresh everything";
});

// App theme (seasonal/occasion colors). Set by developers in the Dev panel; applied to everyone live.
// Cached, so the last theme is applied straight away on launch (setTheme validates the stored value).
const themeKey = cached<ThemeKey>("theme", "default");
// The organization's own theme, when it has one, otherwise everyone's (`themeKey`).
const shownTheme = computed<ThemeKey>(() => {
  const own = org.value?.theme_key;
  return isThemeKey(own) ? own : isThemeKey(themeKey.value) ? themeKey.value : "default";
});
watch(shownTheme, applyTheme, { immediate: true });
const themeBadge = computed(() => THEMES[shownTheme.value].badge);
const themeOverlay = computed(() => THEMES[shownTheme.value].overlay);
function setTheme(value: unknown) {
  themeKey.value = isThemeKey(value) ? value : "default";
}
async function loadTheme() {
  const { data, error } = await supabase.from("app_theme").select("theme_key").eq("id", 1).single();
  if (error) return error;
  setTheme(data?.theme_key);
  markFetched("theme"); // changes also arrive live over Realtime, so this only covers missed events
  return null;
}
// Live connections (lib/live.ts): each call closes one.
let offTheme: (() => void) | undefined;
let offHeader: (() => void) | undefined;
let offUpdate: (() => void) | undefined;
let offProfile: (() => void) | undefined;

async function loadProfile(userId: string | null) {
  if (!userId) {
    stopPresence();
    me.value = null;
    // Signed out: nothing signed-in may stay on disk.
    cachedProfile.value = null;
    forget();
    return null;
  }
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) {
    // Signed in, but nothing to show yet: say so instead of leaving the sign-in form sitting there.
    if (!me.value) unreachable.value = true;
    return error;
  }
  unreachable.value = false;
  if ((data as Profile | null)?.disabled) { await signOutBecause("Your account was deactivated. Ask your administrator."); return null; }
  signedOutReason.value = "";
  me.value = data as Profile | null;
  cachedProfile.value = me.value;
  markFetched("profile");
  // Only the main window announces presence; the alert popup just listens for shouts.
  if (me.value && !isAlertWindow) startPresence(me.value);
  // Tell the database which build this account is running (shown in the Dev tab's App versions card).
  // Only when the account shows another one: each report is a profile UPDATE, which Realtime pushes
  // to every admin and makes them reload their lists.
  if (me.value && !isAlertWindow && me.value.app_version !== __APP_VERSION__) {
    supabase.rpc("report_app_version", { v: __APP_VERSION__ }).then(({ error }) => {
      if (error) console.error("Version report failed", error);
    });
  }
  return null;
}

const header = ref<HTMLElement | null>(null);
// The banner is centred on the window, so it keeps the room the wider side of the bar takes on both.
// When a long name would leave too little, the narrower side gives some back.
const headerStart = ref<HTMLElement | null>(null);
const headerEnd = ref<HTMLElement | null>(null);
const BANNER_MIN = 200;
const bannerRoom = ref({ left: "0px", right: "0px" });
const sides = new ResizeObserver(() => {
  const start = (headerStart.value?.offsetWidth ?? 0) + 22; // plus edge and gap
  const end = (headerEnd.value?.offsetWidth ?? 0) + 22;
  const wide = Math.max(start, end);
  const other = Math.min(wide, (header.value?.clientWidth ?? 0) - wide - BANNER_MIN);
  bannerRoom.value = { left: `${Math.max(start, other)}px`, right: `${Math.max(end, other)}px` };
});
watch([header, headerStart, headerEnd], (els) => {
  sides.disconnect();
  for (const el of els) if (el) sides.observe(el);
});

// Start-up. The window is still hidden: give it its size, then show it, with the first screen already
// drawn. The start-up screen (index.html) stays over it only while there is nothing to draw yet.
const boot = document.getElementById("boot");
function endBoot(fade: boolean) {
  if (!boot) return;
  if (!fade) return boot.remove();
  boot.classList.add("gone");
  setTimeout(() => boot.remove(), 250);
}
let shown = false;
async function present() {
  await nextTick();
  if (!("__TAURI_INTERNALS__" in window)) {
    shown = true;
    if (!loading.value) endBoot(false);
    return;
  }
  const maximize = await fitWindow().catch((e) => { console.warn("Window sizing failed", e); return false; });
  // So the text does not change shape after it appears. Never wait long for it.
  await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 500))]);
  if (!loading.value) endBoot(false);
  shown = true;
  await invoke("app_ready").catch((e) => console.warn("Could not show the window", e));
  if (maximize) await getCurrentWindow().maximize().catch((e) => console.warn("Could not maximize", e));
  void rememberWindowSize().then((stop) => (offResize = stop)).catch((e) => console.warn("Window size is not remembered", e));
}
// Nothing was saved to draw, so the start-up screen was left up: fade it now that there is.
watch(loading, (still) => { if (!still && shown) void nextTick(() => endBoot(true)); });

const menuButton = ref<HTMLButtonElement | null>(null);
const showWhatsNew = ref(false);
const showRequest = ref(false);
const showSupport = ref(false);
// "Shout support" is the developer, listed for everyone but developers themselves. There is none until the
// database has it (supabase/dev_powers.sql).
const support = computed(() => (me.value && me.value.role !== "developer" ? supportCards.value.find((c) => c.id !== me.value!.id) ?? null : null));
watch(() => [me.value?.id, me.value?.org_id] as const, ([id]) => { if (id && !isAlertWindow) void loadSupport(); }, { immediate: true });
// "Shout" beside someone in Organizations: their chat is on the People tab.
watch(chatRequest, (person) => { if (person) tab.value = "people"; }, { flush: "sync" });
// Closing the menu would drop keyboard focus, so it goes back to the button that opened it.
function fromMenu(open: () => void) {
  menuOpen.value = false;
  menuButton.value?.focus();
  open();
}

// My own name, role or photo changed (by an admin, or on another computer): apply it straight away.
watch(() => me.value?.id, (id) => {
  offProfile?.();
  offProfile = undefined;
  if (!id || isAlertWindow) return;
  offProfile = live(`profile-${id}`, (ch) => ch
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${id}` },
      (payload) => {
        if (me.value?.id !== id) return;
        if ((payload.new as Profile).disabled) { void signOutBecause("Your account was deactivated. Ask your administrator."); return; }
        me.value = { ...me.value, ...(payload.new as Profile) };
        cachedProfile.value = me.value;
      })
    // A DELETE cannot be filtered by the database, so every delete arrives and only mine is acted on.
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "profiles" },
      (payload) => {
        if (me.value?.id === id && (payload.old as { id?: string }).id === id) void signOutBecause("Your account was removed. Ask your administrator.");
      }),
  (again) => { if (again) void loadProfile(id); });
}, { immediate: true });
// The people and groups lists, and the organization's plan, stay live for as long as this account is signed in.
watch(() => [me.value?.id, me.value?.role, me.value?.org_id, me.value?.disabled] as const, () => {
  const m = me.value;
  // The popup window only needs the organization, for its theme.
  if (isAlertWindow) { if (m && !m.disabled) startOrgLive(m.org_id); else stopOrgLive(false); return; }
  if (!m || m.disabled) { stopDirectory(!m); stopOrgLive(!m); return; }
  // Receivers have no people list to keep.
  if (m.role === "receiver") stopDirectory(false); else startDirectory(m);
  startOrgLive(m.org_id);
}, { immediate: true });
// A developer's "Push update" aimed at this organization alone.
watch(() => [org.value?.id, org.value?.pushed_at] as const, ([id, at], [wasId, was]) => {
  if (!isAlertWindow && id && id === wasId && at && at !== was) void checkForUpdates(true);
});
// An account that stops being an admin must not be left on a tab it can no longer see.
watch(() => me.value?.role, (role) => { if (!isAdminRole(role)) tab.value = "people"; });

let sub: { unsubscribe(): void } | null = null;
let offRefresh: (() => void) | null = null;
let offActive: (() => void) | undefined;
let offResize: (() => void) | undefined;
onMounted(async () => {
  if ("__TAURI_INTERNALS__" in window && !isAlertWindow) {
    // Only the main window checks for updates; the alert popup is short-lived.
    startUpdateChecks();
  }
  // The refresh button checks for a new release, then reloads the signed-in user's profile too
  // (role or name may have changed). Data errors throw, which marks the refresh as failed in the
  // status line. Update problems are shown by the update notice instead.
  offRefresh = onRefresh(async () => {
    refreshStep.value = "Checking for updates…";
    const [, errors] = await Promise.all([
      isAlertWindow ? null : checkForUpdates(),
      Promise.all([
        me.value ? loadProfile(me.value.id) : null,
        loadHeaderMessage(),
        loadTheme(),
        me.value && !isAlertWindow ? loadSupport().then(() => null) : null,
      ]),
    ]);
    const failed = errors.find(Boolean);
    if (failed) throw failed;
  });
  // Theme changes from a developer reach every open window immediately.
  offTheme = live("app-theme", (ch) => ch
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "app_theme" },
      (payload) => setTheme(payload.new.theme_key)),
  (again) => { if (again) void loadTheme(); });
  // The popup window shows no header, so only the main window follows these.
  if (!isAlertWindow) {
    offHeader = live("app-header", (ch) => ch
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "header_message" },
        (payload) => { headerMessage.value = payload.new as HeaderMessage; markFetched("header"); }),
    (again) => { if (again) void loadHeaderMessage(); });
    // Catch up on anything missed while the app was hidden, but only once the cached copy has aged.
    offActive = onActive(() => {
      if (!isFresh("header", 30 * MINUTES)) void loadHeaderMessage();
      if (!isFresh("theme", 60 * MINUTES)) void loadTheme();
      if (me.value && !isFresh("profile", 30 * MINUTES)) void loadProfile(me.value.id);
      checkIfStale(30 * MINUTES);
    });
    // A developer's "Push update" changes this row; every open app checks for the new release now.
    // A push sent while the connection was down is not delivered later, so look after reconnecting.
    offUpdate = live("app-update", (ch) => ch
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "app_update" },
        () => void checkForUpdates(true)),
    () => checkIfStale(MINUTES));
  }
  // Paint from the cache first: the saved theme, and the saved profile when it belongs to the stored session.
  // Fresh data then replaces these values as soon as the requests finish.
  setTheme(themeKey.value);
  if (!isAlertWindow) void present();
  const { data, error: sessionError } = await supabase.auth.getSession();
  const userId = data.session?.user.id ?? null;
  // The session could not be renewed because the server is unreachable. That is not a sign-out:
  // keep the cached data and wait for the connection.
  const offline = !userId && !!sessionError && isAuthRetryableFetchError(sessionError);
  if (offline) unreachable.value = true;
  else if (userId && cachedProfile.value?.id === userId) {
    if (!isAlertWindow) startPresence(cachedProfile.value);
  } else if (me.value) {
    // The saved copy belongs to a session that is gone, or to someone else.
    me.value = null;
    loading.value = true;
  }
  // Startup reuses the cached profile, header message and theme while they are young (the Refresh
  // button always fetches). A different user, or a first run, always loads.
  // A new build always reloads the profile once, because that is what reports the app version.
  const profileFresh = !!userId && cachedProfile.value?.id === userId && isFresh("profile", 30 * MINUTES)
    && cachedProfile.value.app_version === __APP_VERSION__;
  const shared = Promise.all([
    isFresh("header", 30 * MINUTES) && headerMessage.value ? null : loadHeaderMessage(),
    isFresh("theme", 60 * MINUTES) ? null : loadTheme(),
  ]);
  // Signed out, the sign-in page is already in use: listen for the sign-in without waiting for these.
  await Promise.all([profileFresh || offline ? null : loadProfile(userId), userId ? shared : null]);
  refreshState.value = offline ? "error" : "ok";
  refreshedAt.value = new Date();
  loading.value = false;
  sub = supabase.auth.onAuthStateChange((event, s) => {
    const uid = s?.user.id ?? null;
    // Only a real sign-out clears the app. "No session" at startup can simply mean "offline".
    if (!uid) {
      if (event === "SIGNED_OUT") {
        unreachable.value = false;
        setTimeout(() => loadProfile(null), 0);
      }
      return;
    }
    // Egress: token refreshes and window-focus SIGNED_IN events fire often; only reload the
    // profile when the signed-in user changed, or after being offline.
    if (uid === me.value?.id && !unreachable.value) return;
    // Defer: don't await supabase calls inside the callback.
    setTimeout(() => loadProfile(uid), 0);
  }).data.subscription;
});
onUnmounted(() => {
  offRefresh?.();
  sub?.unsubscribe();
  offActive?.();
  offResize?.();
  sides.disconnect();
  offTheme?.();
  offHeader?.();
  offProfile?.();
  offUpdate?.();
  stopPresence();
  stopUpdateChecks();
});

// A tick for a moment after a refresh someone asked for, so the click visibly did something.
const refreshed = ref(false);
let refreshedTimer: ReturnType<typeof setTimeout> | undefined;
async function onRefreshClick() {
  if (refreshing.value) return;
  refreshed.value = false;
  clearTimeout(refreshedTimer);
  await refreshAll();
  if (refreshState.value !== "ok") return;
  refreshed.value = true;
  refreshedTimer = setTimeout(() => { refreshed.value = false; }, 2000);
}

function onAvatarSaved(url: string | null) {
  if (me.value) me.value.avatar_url = url;
}

// Signing out: nothing of this account's stays, in memory or on this computer.
function forget() {
  forgetOutside();
  forgetAdding();
  forgetResources();
  forgetAuditLog();
  forgetGifs();
  clearCache();
}

async function signOutBecause(reason: string) {
  signedOutReason.value = reason;
  await logout();
}

async function logout() {
  stopDirectory(true);
  stopOrgLive(true);
  // Leave presence first so others see us go offline immediately.
  stopPresence();
  try {
    // Try a global sign-out first. If the server call fails (offline, or the
    // token was already revoked from another device), fall back to clearing
    // the local session so the desktop app still signs out.
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: "local" });
  } catch (e) {
    console.error("Sign-out failed", e);
    await supabase.auth.signOut({ scope: "local" }).catch((e) => console.warn("Sign-out request failed; local session cleared anyway", e?.message ?? e));
  } finally {
    // Always leave the signed-in view, even if the network calls failed. With no network the auth
    // library cannot remove an expired session itself, so make sure nothing is left behind.
    for (const k of Object.keys(localStorage)) if (/^sb-.+-auth-token/.test(k)) localStorage.removeItem(k);
    unreachable.value = false;
    me.value = null;
    // Remove this account's cached data so the next sign-in (or another person) never sees it.
    cachedProfile.value = null;
    forget();
  }
}
</script>

<template>
  <NotificationModal v-if="isAlertWindow && me" :me="me" />
  <div v-else-if="isAlertWindow" />
  <div v-else class="relative flex h-screen w-screen flex-col overflow-hidden bg-[var(--theme-bg)] text-slate-900">
  <!-- Decorative theme layer: sits behind the header and content (those are raised with z-10) -->
  <div v-if="themeOverlay !== 'none'" :class="`theme-overlay theme-overlay--${themeOverlay}`" aria-hidden="true" />
  <!-- Screens cross over each other: the window itself never changes. -->
  <Transition name="screen" :duration="500">
  <div v-if="loading" key="loading" class="flex flex-1 flex-col items-center justify-center gap-3 bg-surface" role="status" aria-label="Loading">
    <div class="h-8 w-8 animate-spin rounded-full border-[3px] border-emerald-600/20 border-t-emerald-600" />
    <div class="flex items-center gap-1" aria-hidden="true">
      <span v-for="i in 3" :key="i" class="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-600" :style="{ animationDelay: `${(i - 1) * 150}ms` }" />
    </div>
  </div>
  <div v-else-if="!me && unreachable" key="offline" class="flex flex-1 flex-col items-center justify-center gap-3 bg-surface px-6 text-center">
    <p class="text-base font-semibold">Can't reach the server</p>
    <p class="text-xs text-slate-500">You are still signed in. Check the connection, then try again.</p>
    <AppButton @click="reload">Try again</AppButton>
    <AppButton variant="ghost" size="sm" @click="logout">Sign out</AppButton>
  </div>
  <LoginView v-else-if="!me" key="login" :notice="signInNotice" />
  <div v-else key="app" class="app-screen flex min-h-0 flex-1 flex-col">
    <header ref="header" class="relative z-30 flex h-bar shrink-0 items-center gap-2 [background:var(--theme-header)] px-3"
      :class="me.role === 'receiver' ? 'border-b border-line' : ''">
      <div ref="headerStart" class="flex shrink-0 items-center gap-2 self-stretch">
      <span v-if="themeBadge" class="text-base leading-none" aria-hidden="true">{{ themeBadge }}</span>
      <p v-if="me.role === 'receiver'" class="hdr-fg-text flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-700">
        <span class="h-2 w-2 rounded-full bg-emerald-600" />{{ onlineIds.size }} online
      </p>
      <!-- Browser-style tabs: the open one runs into the band below the bar. -->
      <nav v-else class="app-tabs shrink-0 self-end" :data-open="tab" :data-single="isAdminRole(me.role) ? undefined : ''"
        :class="isAdminRole(me.role) ? 'w-[14rem]' : 'w-[7.5rem]'">
        <span class="app-tab-slider" aria-hidden="true" />
        <button type="button" class="app-tab" :aria-current="tab === 'people' ? 'page' : undefined"
          @click="tab = 'people'">
          <span><Users class="h-3.5 w-3.5 shrink-0" />People</span></button>
        <button v-if="isAdminRole(me.role)" type="button" class="app-tab" :aria-current="tab === 'admin' ? 'page' : undefined"
          @click="tab = 'admin'">
          <span><Settings class="h-3.5 w-3.5 shrink-0" />Manage</span></button>
      </nav>
      </div>
      <div class="absolute inset-y-0 flex items-center" :style="bannerRoom">
        <HeaderNotice :notice="notice" @close="closeMessage" />
      </div>
      <!-- The same spot, when nothing is being said. Hidden, not removed: an open logo window stays. -->
      <div v-show="!notice" class="pointer-events-none absolute inset-y-0 flex items-center justify-center" :style="bannerRoom">
        <HeaderLogo :can-edit="me.role === 'owner' || me.role === 'developer'" :themed="shownTheme !== 'default'" />
      </div>
      <div ref="headerEnd" class="ml-auto flex shrink-0 items-center gap-2">
      <button v-if="messageClosed" type="button" class="refresh-btn" title="Show message" aria-label="Show message" @click="reopenMessage">
        <MegaphoneIcon class="h-4 w-4" />
      </button>
      <button type="button" class="refresh-btn" title="Suggest a feature" aria-label="Suggest a feature" @click="showRequest = true">
        <Lightbulb class="h-4 w-4" />
      </button>
      <!-- Follows Windows until pressed; the icon is what you switch to. -->
      <button type="button" class="refresh-btn" :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        aria-label="Dark mode" :aria-pressed="isDark" @click="toggleAppearance($event.currentTarget as Element)">
        <component :is="isDark ? Sun : Moon" :key="String(isDark)" class="mode-icon h-4 w-4" />
      </button>
      <button type="button" class="refresh-btn" :title="refreshTitle" aria-label="Refresh"
        :aria-busy="refreshing" :disabled="refreshing" @click="onRefreshClick">
        <Check v-if="refreshed && !refreshing" class="h-4 w-4" data-done />
        <RotateCw v-else class="h-4 w-4" :class="{ 'animate-spin': refreshing }" />
      </button>
      <div class="relative flex shrink-0">
        <button ref="menuButton" type="button" class="hdr-fg flex h-control items-center gap-2 rounded-md pl-0.5 pr-2.5 text-slate-800 hover:bg-slate-100"
          title="Account menu" aria-haspopup="menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
          <UserAvatar :user="me" size-class="h-7 w-7" />
          <span class="max-w-[190px] truncate text-sm font-medium">{{ me.full_name }}</span>
          <ChevronDown class="h-3.5 w-3.5 opacity-70" />
        </button>
        <div v-if="menuOpen" class="fixed inset-0 z-10" @click="menuOpen = false" />
        <Transition enter-active-class="transition duration-150" enter-from-class="-translate-y-1 opacity-0"
          leave-active-class="transition duration-100" leave-to-class="-translate-y-1 opacity-0">
        <div v-if="menuOpen" role="menu"
          class="absolute right-0 top-full z-20 mt-1 w-64 overflow-hidden rounded-lg border border-line bg-surface py-1 text-ink shadow-lg">
          <div class="border-b border-line-soft px-3 pb-2 pt-1">
            <p class="truncate text-sm font-semibold">{{ me.full_name }}</p>
            <p class="truncate text-xs text-ink-muted">{{ me.department }}</p>
          </div>
          <button role="menuitem" class="mt-1 flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-100"
            @click="fromMenu(() => (showProfile = true))">
            <UserRoundPen class="h-4 w-4 text-ink-muted" /> Edit profile
          </button>
          <button role="menuitem" class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-100"
            @click="fromMenu(() => (showWhatsNew = true))">
            <Sparkles class="h-4 w-4 text-ink-muted" /> What's new
          </button>
          <button v-if="support" role="menuitem" class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-100"
            @click="fromMenu(() => (showSupport = true))">
            <LifeBuoy class="h-4 w-4 text-ink-muted" /> Shout support
            <span class="min-w-0 flex-1 truncate text-right text-xs text-ink-muted">{{ support.full_name }}</span>
          </button>
          <div class="my-1 border-t border-line-soft" />
          <button role="menuitem" class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 dark:text-red-400 hover:bg-red-50"
            @click="menuOpen = false; logout()">
            <LogOut class="h-4 w-4" /> Sign out
          </button>
          <VersionLine class="border-t border-line-soft px-3 pb-1 pt-2" />
        </div>
        </Transition>
      </div>
      </div>
    </header>
    <!-- A strip below the tabs, like a browser's toolbar: the open tab runs into it, not into the page. -->
    <div v-if="me.role !== 'receiver'" ref="band" class="app-band relative z-20 h-2 shrink-0 border-b border-line bg-tab-open" aria-hidden="true" />

    <main id="app-main" class="relative z-10 flex min-h-0 flex-1">
      <!-- Receivers see their shout history here; new shouts still arrive in their popup window. -->
      <!-- KeepAlive: switching tabs reuses the mounted view and its data instead of re-fetching into an empty state -->
      <Transition :name="tab === 'admin' ? 'view-forward' : 'view-back'" mode="out-in">
        <KeepAlive>
          <ReceiverView v-if="me.role === 'receiver'" :me="me" />
          <SenderView v-else-if="tab === 'people'" :me="me" />
          <AdminView v-else-if="isAdminRole(me.role) && tab === 'admin'" :is-dev="me.role === 'developer'" :is-owner="me.role === 'owner'" :me-id="me.id"
            :header-message="headerMessage" :theme-key="themeKey" @header-saved="headerMessage = $event" @theme-saved="setTheme" />
        </KeepAlive>
      </Transition>
    </main>
    <WhatsNew v-model:open="showWhatsNew" />
    <FeatureRequestDialog :open="showRequest" @close="showRequest = false" />
    <SupportDialog v-if="support" :open="showSupport" :me="me" :contact="support" @close="showSupport = false" />
    <ProfileModal :open="showProfile" :me="me" @close="showProfile = false" @saved="onAvatarSaved" />
  </div>
  </Transition>
  </div>
</template>
