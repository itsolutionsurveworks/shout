<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { listen, supabase, type Notification, type Profile } from "../lib/supabase";
import UserAvatar from "../components/UserAvatar.vue";
import MessageContent from "../components/MessageContent.vue";
import { clampShout, maxFor, SHOUT_MAX } from "../lib/limits";
import { Check } from "lucide-vue-next";
import MegaphoneIcon from "../components/ui/MegaphoneIcon.vue";
import { onActive } from "../lib/active";
import { captionOf, gifUrl, imageSize } from "../lib/media";
import { useEscape } from "../lib/dismiss";
import { syncAppearance } from "../lib/appearance";
import { SHOUT_OPEN_KEY } from "../lib/updater";

const props = defineProps<{ me: Profile }>();

const queue = ref<{ n: Notification; sender: Profile | null }[]>([]);
const now = ref(Date.now());
const replyError = ref("");
// getCurrentWindow() only works inside the Tauri desktop app. In a plain browser
// (npm run dev) it's null and the window calls are skipped, so the modal still works.
const win = "__TAURI_INTERNALS__" in window ? getCurrentWindow() : null;

const current = computed(() => queue.value[0] ?? null);
// Big letters for a short shout, smaller as it gets longer, so the buttons stay on screen.
const textSize = computed(() => {
  const message = current.value?.n.message ?? "";
  const length = (captionOf(message) || message).length;
  return length > SHOUT_MAX ? "text-sm" : length > 100 ? "text-base" : "text-shout";
});

// The popup has a fixed width but its height follows the content (text length, GIF size),
// so the alert window is resized to fit whatever is showing.
const BASE_WIDTH = 520;
// Photos get a wider window so they show at (up to) their real, sharp size instead of shrunk to fit 520px.
const alertWidth = computed(() => {
  const size = current.value ? imageSize(current.value.n.message) : null;
  if (!size) return BASE_WIDTH;
  const imgW = Math.min(size.w, (imgMaxH * size.w) / size.h);
  return Math.round(Math.min(Math.max(BASE_WIDTH, imgW + 72), window.screen.availWidth - 80));
});
const root = ref<HTMLElement | null>(null);
let ro: ResizeObserver | null = null;
// Room left for the image once the header, sender row, buttons and padding are accounted for.
const imgMaxH = Math.max(200, window.screen.availHeight - 80 - 370);
async function fitWindow() {
  if (!win || !root.value) return;
  // Round up so sub-pixel layout never leaves the window a pixel short (which shows a scrollbar).
  const height = Math.min(Math.ceil(root.value.getBoundingClientRect().height), window.screen.availHeight - 80);
  await win.setSize(new LogicalSize(alertWidth.value, height));
}
watch(alertWidth, async () => {
  await nextTick();
  await fitWindow();
  await win?.center();
});
// Re-measure whenever the content changes size (new shout, GIF finishing loading, reply box opening).
watch(root, (el) => {
  ro?.disconnect();
  if (!el) return;
  ro = new ResizeObserver(() => { fitWindow().catch((e) => console.error("Resize failed", e)); });
  ro.observe(el);
});
// Bring a new shout to the middle of the screen, since its height may differ from the last one.
// Centre only after the new size is applied; centring first and resizing afterwards leaves the window off-centre.
watch(() => current.value?.n.id, async () => {
  await nextTick();
  if (!win) return;
  await fitWindow();
  await win.center();
});
// The alert window is sized to its content, so the page itself must never scroll.
if (win) {
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
}
onUnmounted(() => {
  ro?.disconnect();
  if (win) {
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
  }
});

const waiting = computed(() => queue.value.length - 1);

// Every shout id shown or queued so far. Realtime and the catch-up poll can both deliver the
// same shout, so this makes sure one shout never opens twice (and never gets lost by a race).
const seen = new Set<string>();
const senders = new Map<string, Profile>();

async function loadSender(id: string) {
  if (!senders.has(id)) {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", id).single();
    if (error) return console.error("Sender lookup failed", error);
    senders.set(id, data as Profile);
  }
  for (const item of queue.value) if (item.n.sender_id === id) item.sender = senders.get(id)!;
}

const chime = new Audio("/chime.mp3");
chime.preload = "auto";
// Played once the window is up: a page that is still hidden may hold the sound back.
function playChime() {
  chime.currentTime = 0;
  chime.play().catch((e) => console.warn("Chime blocked", e?.message ?? e));
}

// The popup opens first; the sender's name and the "delivered" receipt follow. A shout must not
// wait on two round trips before it appears.
function enqueue(n: Notification) {
  if (seen.has(n.id) || n.status === "acknowledged") return;
  seen.add(n.id);
  syncAppearance(); // in case light or dark was changed in the main window
  queue.value.push({ n, sender: senders.get(n.sender_id) ?? null });
  // Size the hidden window to the new content first, then show it; show it even if sizing fails.
  nextTick().then(fitWindow)
    .catch((e) => console.error("Resize failed", e))
    .then(raiseWindow)
    .catch((e) => console.error("Could not show the shout", e))
    .then(playChime);
  loadSender(n.sender_id).catch((e) => console.error("Sender lookup failed", e));
  if (n.status === "sent") {
    supabase.from("notifications").update({ status: "delivered" }).eq("id", n.id)
      .then(({ error }) => error && console.error("Delivery receipt failed", error));
  }
}

const replying = ref(false);
const replyText = ref("");
const replyInput = ref<HTMLInputElement | null>(null);
const busy = ref(false);
// Set once the reply for a shout is stored, so a retry does not send it twice.
const repliedTo = new Set<string>();

async function startReply() {
  replying.value = true;
  await nextTick();
  replyInput.value?.focus();
}
useEscape(() => replying.value, () => { replying.value = false; });

// Take a shout off the queue (acknowledged here or on another computer).
async function dismiss(id: string) {
  const wasCurrent = queue.value[0]?.n.id === id;
  queue.value = queue.value.filter((item) => item.n.id !== id);
  if (wasCurrent) {
    replyError.value = "";
    replying.value = false;
    replyText.value = "";
  }
  if (!queue.value.length && win) {
    await win.setAlwaysOnTop(false);
    await win.hide(); // back to the system tray
  }
}

// Acknowledge the current shout; with `reply`, also send that text back to its sender.
async function acknowledge(reply?: string) {
  const item = queue.value[0];
  // busy: a double click must not acknowledge the next shout in the queue as well.
  if (!item || busy.value) return;
  busy.value = true;
  replyError.value = "";
  try {
    if (reply && !repliedTo.has(item.n.id)) {
      const { error: e } = await supabase.from("notifications")
        .insert({ sender_id: props.me.id, recipient_id: item.n.sender_id, message: reply, batch_id: crypto.randomUUID(), group_id: null });
      if (e) {
        console.error("Reply failed", e);
        replyError.value = e.message.includes("Spam Detected") ? "Spam Detected, wait a few seconds."
          : e.code === "42501" ? "Replies are not enabled for your account yet. Press Acknowledged instead."
          : `Couldn't send reply: ${e.message}`;
        return;
      }
      repliedTo.add(item.n.id);
    }
    const { error } = await supabase.from("notifications").update({ status: "acknowledged" }).eq("id", item.n.id);
    if (error) {
      // Keep the shout on screen so the user can retry instead of silently losing it.
      console.error("Acknowledge failed", error);
      replyError.value = `Couldn't acknowledge: ${error.message}`;
      return;
    }
    await dismiss(item.n.id);
  } finally {
    busy.value = false;
  }
}

// While a shout is unacknowledged, re-raise the popup every REPOP_MS so it can't stay
// buried under other windows. Stops as soon as the queue is empty.
const REPOP_MS = 5_000;
let repop: ReturnType<typeof setInterval> | undefined;

async function raiseWindow() {
  if (!win) return;
  await win.show();
  await win.unminimize();
  await win.setAlwaysOnTop(true);
  await win.setFocus();
}

function startRepop() {
  if (repop || !win) return;
  repop = setInterval(() => {
    if (queue.value.length === 0) return stopRepop();
    raiseWindow().catch((e) => console.error("Re-pop failed", e));
  }, REPOP_MS);
}

function stopRepop() {
  clearInterval(repop);
  repop = undefined;
}

watch(() => queue.value.length, (len) => {
  localStorage.setItem(SHOUT_OPEN_KEY, String(len)); // the main window holds updates while this is open
  if (len > 0) startRepop(); else stopRepop();
}, { immediate: true });

// Pull every shout still waiting for this user. Runs on connect, after every reconnect, and on a
// timer, so a shout is never missed even if the realtime socket dropped (the alert window is
// often hidden, and Windows throttles hidden webviews).
async function loadPending() {
  // Only shouts queued before the request can be judged by its answer.
  const queuedBefore = queue.value.map((item) => item.n.id);
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("recipient_id", props.me.id)
    .in("status", ["sent", "delivered"])
    .order("created_at");
  if (error) return console.error("Could not load pending shouts", error);
  const pending = (data ?? []) as Notification[];
  const stillPending = new Set(pending.map((n) => n.id));
  for (const id of queuedBefore) if (!stillPending.has(id)) await dismiss(id);
  pending.forEach(enqueue);
}

const CATCH_UP_MS = 180_000; // egress: Realtime is primary, this only recovers dropped events
let catchUp: ReturnType<typeof setInterval> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let stopped = false;
let retries = 0;

const sentAt = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function ago(iso: string) {
  const s = Math.max(0, Math.round((now.value - Date.parse(iso)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} sec ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// Live inbox. If the socket errors or closes, it is rebuilt after a short delay.
let channel: ReturnType<typeof supabase.channel> | null = null;
function connect() {
  if (stopped) return;
  const filter = `recipient_id=eq.${props.me.id}`;
  const ch = supabase.channel(`inbox-${props.me.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter },
      (p) => enqueue(p.new as Notification))
    // Acknowledged on another computer: stop popping up here too.
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter },
      (p) => {
        const n = p.new as Notification;
        if (n.status === "acknowledged" && queue.value.some((item) => item.n.id === n.id)) void dismiss(n.id);
      });
  channel = ch;
  listen(ch, (status) => {
    if (ch !== channel) return; // a replaced channel reporting that it closed
    if (status === "SUBSCRIBED") { retries = 0; return loadPending(); } // also re-runs after reconnects
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      channel = null;
      supabase.removeChannel(ch);
      clearTimeout(retry);
      retry = setTimeout(connect, Math.min(3_000 * 2 ** retries++, 120_000)); // exponential backoff
    }
  });
}

let clock: ReturnType<typeof setInterval> | undefined;
let offActive: (() => void) | undefined;
onMounted(() => {
  clock = setInterval(() => (now.value = Date.now()), 5_000);
  connect();
  offActive = onActive(() => loadPending().catch((e) => console.error("Catch-up failed", e)), 30_000);
  catchUp = setInterval(() => loadPending().catch((e) => console.error("Catch-up failed", e)), CATCH_UP_MS);
});
onUnmounted(() => {
  stopped = true;
  clearInterval(clock);
  clearInterval(catchUp);
  offActive?.();
  clearTimeout(retry);
  stopRepop();
  if (channel) supabase.removeChannel(channel);
});
</script>

<template>
  <!-- Fills the alert window (no dimming overlay of the main app). The thin gray line is drawn over the
       content, and the box has no color of its own, so nothing light can show at the rounded corners. -->
  <div v-if="current" ref="root" :style="{ width: `${alertWidth}px` }" class="relative flex flex-col overflow-hidden rounded-2xl font-sans text-slate-900 after:pointer-events-none after:absolute after:inset-0 after:rounded-2xl after:border after:border-slate-300">
    <!-- Header: same bar style as the chat header, emerald for an incoming alert -->
    <header class="on-dark flex shrink-0 items-center justify-between border-b-4 border-brand-stripe bg-brand-bar px-4 py-2.5 text-white">
      <span class="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider dark:text-emerald-400">
        <MegaphoneIcon class="h-5 w-5 shrink-0" aria-hidden="true" />Incoming shout
      </span>
      <span class="flex items-center gap-2 text-2xs text-white/95">
        {{ ago(current.n.created_at) }}
        <span v-if="queue.length > 1" class="rounded-full bg-black/25 px-2 py-0.5 font-semibold text-white">
          1 of {{ queue.length }}
        </span>
      </span>
    </header>

    <!-- Sender -->
    <div class="flex shrink-0 items-center gap-3 bg-surface px-4 py-3">
      <UserAvatar :user="current.sender ?? {}" size-class="h-14 w-14" />
      <div class="min-w-0">
        <h2 class="truncate text-shout-name font-semibold">{{ current.sender?.full_name ?? "Someone" }}</h2>
        <p class="truncate text-xs text-ink-muted">{{ current.sender?.department }}</p>
      </div>
    </div>

    <!-- Message: a bubble in the accent color on the chat wallpaper -->
    <div class="wallpaper flex items-center px-4 py-3">
      <!-- As wide as what it says, with the tail pointing up to whoever sent it. -->
      <div data-bubble class="relative w-fit min-w-[11rem] max-w-full rounded-2xl rounded-tl-none bubble-accent px-4 pb-2.5 shadow-sm"
        :class="gifUrl(current.n.message) ? 'pt-4' : 'pt-2.5'">
        <span class="absolute -left-2 top-0 h-3 w-[calc(0.5rem+1px)] bubble-accent [clip-path:polygon(0_0,100%_0,100%_100%)]" aria-hidden="true" />
        <!-- Images show whole (never cropped): the window grows to fit, capped to what the screen can hold.
             Long pasted links use smaller text so the buttons stay on screen. The time shares the last
             line when there is room, as in the chats. -->
        <div :class="gifUrl(current.n.message) ? 'flex flex-col' : 'flex flex-wrap items-end justify-end gap-x-3'">
          <MessageContent :text="current.n.message" img-class="mx-auto block max-w-full" :max-h="imgMaxH" :zoomable="false"
            :text-class="`mr-auto min-w-0 font-semibold text-ink ${textSize}`">
            <span class="ml-auto shrink-0 text-2xs text-ink-muted">{{ sentAt(current.n.created_at) }}</span>
          </MessageContent>
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="shrink-0 space-y-2 bg-surface px-4 py-3">
      <p v-if="waiting" class="mx-auto flex w-fit items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
        <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" />{{ waiting }} more {{ waiting === 1 ? "shout" : "shouts" }} waiting
      </p>
      <p v-if="replyError" class="text-center text-sm text-red-600 dark:text-red-400" role="alert">{{ replyError }}</p>
      <!-- Same height as the buttons below, so the window keeps its size when switching between them. -->
      <form v-if="replying" class="flex h-11 items-center gap-2" @submit.prevent="replyText.trim() && acknowledge(replyText.trim())">
        <div class="relative h-full flex-1">
          <input ref="replyInput" v-model="replyText" @input="replyText = clampShout(replyText)" placeholder="Type a reply" aria-label="Reply"
            class="h-full w-full rounded-lg border border-line bg-surface-muted pl-3 pr-14 text-sm focus:border-emerald-600 focus:outline-none" />
          <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-2xs tabular-nums"
            :class="replyText.length >= maxFor(replyText) ? 'font-semibold text-red-600 dark:text-red-400' : 'text-ink-muted'">
            {{ replyText.length }}/{{ maxFor(replyText) }}
          </span>
        </div>
        <button type="button" class="h-full rounded-full px-3 text-sm text-slate-600 hover:bg-slate-100" @click="replying = false">Cancel</button>
        <button :disabled="!replyText.trim() || busy" class="h-full rounded-full bg-emerald-600 px-4 text-sm font-semibold text-on-accent disabled:opacity-40">
          {{ busy ? "Sending…" : "Send" }}
        </button>
      </form>
      <!-- Acknowledged takes the room; capped so that it stays button-sized under a wide photo. -->
      <div v-else class="mx-auto flex w-full max-w-[540px] gap-2">
        <button class="h-11 shrink-0 rounded-full px-6 text-sm font-semibold text-emerald-700 dark:text-emerald-400 ring-1 ring-inset ring-emerald-600 transition hover:bg-emerald-50 active:scale-[0.98]"
          @click="startReply">Reply</button>
        <button :disabled="busy" class="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-emerald-600 text-sm font-semibold text-on-accent shadow-sm transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          @click="acknowledge()"><Check class="h-4 w-4" />Acknowledged</button>
      </div>
    </div>
  </div>
</template>
