<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { vKeepScroll } from "../lib/keepScroll";
import { ArrowDown, ImagePlus, Send, Smile, X } from "lucide-vue-next";
import EmptyState from "./ui/EmptyState.vue";
import MegaphoneIcon from "./ui/MegaphoneIcon.vue";
import LoadingRows from "./ui/LoadingRows.vue";
import GroupAvatar from "./GroupAvatar.vue";
import EmojiGifPicker from "./EmojiGifPicker.vue";
import { supabase, type Profile } from "../lib/supabase";
import { dayLabel, type ChatGroup, type ChatMessage } from "../lib/thread";
import { SUPPORT } from "../lib/outside";
import UserAvatar from "./UserAvatar.vue";
import MessageBubble from "./MessageBubble.vue";
import MessageInfo from "./MessageInfo.vue";
import QuickShouts from "./QuickShouts.vue";
import GroupMembersPanel from "./GroupMembersPanel.vue";
import UserInfoPanel from "./UserInfoPanel.vue";
import { clampShout, maxFor } from "../lib/limits";
import { CAPTION_MAX, localCopies, photoBox, withCaption } from "../lib/media";
import { useEscape } from "../lib/dismiss";

const props = defineProps<{
  me: Profile;
  user: Profile | null;
  group: ChatGroup | null;
  people: Profile[];
  online: Set<string>;
  messages: ChatMessage[];
  canSend: boolean;
  support?: string; // the id of "Shout support"
  // "Load earlier messages" button: shown when older history may exist; loading while it is fetched.
  canEarlier?: boolean;
  loadingEarlier?: boolean;
  loading?: boolean; // the first history is still on its way
  // Resolves to false when the shout did not go out.
  send: (text: string) => Promise<boolean>;
  // A send that keeps today's recipients, for pictures: switching chats while one uploads must not redirect it.
  addressed: () => (text: string) => Promise<boolean>;
}>();
const emit = defineEmits<{ earlier: []; error: [m: string]; groupPhoto: [id: string, url: string | null]; groupRename: [id: string, name: string] }>();

// One draft per chat: text typed for one person must never be sent to the next one you click.
const drafts = ref<Record<string, string>>({});
const chatKey = computed(() => (props.user ? `u:${props.user.id}` : `g:${props.group?.id}`));
const draft = computed({
  get: () => drafts.value[chatKey.value] ?? "",
  set: (text: string) => { drafts.value[chatKey.value] = text; },
});
const sending = ref(false);
const showPicker = ref(false);
const infoKey = ref<string | null>(null);
const showInfo = ref(false);
const scroller = ref<HTMLElement | null>(null);
const infoMsg = computed(() => props.messages.find((m) => m.key === infoKey.value) ?? null);

const memberOnline = computed(() => props.group?.members.filter((m) => props.online.has(m)).length ?? 0);
const isOnline = computed(() => (props.user ? props.online.has(props.user.id) : memberOnline.value > 0));
// Someone reached as support, or from another organization, is labelled with that instead of being "offline".
const label = computed(() => (props.user?.id === props.support ? SUPPORT : props.user?.org_name));
const subtitle = computed(() =>
  props.user
    ? label.value ? (isOnline.value ? `${label.value} · online` : label.value) : isOnline.value ? "online" : "offline"
    : `${memberOnline.value} of ${props.group?.members.length ?? 0} online`);
// The message box stays where it is when sending isn't possible, and says why.
const placeholder = computed(() =>
  props.canSend ? (ready.value ? "Add a message to the photo" : "Type a message")
    : props.user ? "Offline. Shouts reach online people only."
    : "Nobody in this group is online.");
watch(() => props.canSend, (can) => { if (!can) showPicker.value = false; });

// Timeline: every message in the conversation (sent and received), oldest first, with a date
// separator whenever the day changes. Messages that follow closely from the same person form a run.
const RUN_GAP_MS = 10 * 60_000;
const items = computed(() => {
  let last = "";
  let prev: ChatMessage | undefined;
  const list = props.messages.map((m) => {
    const day = new Date(m.created_at).toDateString();
    const sep = day !== last ? dayLabel(m.created_at) : null;
    const first = !!sep || !prev || prev.sender_id !== m.sender_id || prev.group_id !== m.group_id
      || Date.parse(m.created_at) - Date.parse(prev.created_at) > RUN_GAP_MS;
    last = day;
    prev = m;
    return { m, sep, first };
  });
  return list.map((item, i) => ({ ...item, last: list[i + 1]?.first ?? true }));
});
// The character counter only shows up when the limit is in sight.
const limit = computed(() => (ready.value ? Math.min(maxFor(draft.value), CAPTION_MAX) : maxFor(draft.value)));
const nearLimit = computed(() => draft.value.length >= limit.value * 0.8);
const nameOf = (id: string) => props.people.find((p) => p.id === id)?.full_name ?? "Someone";

async function submit() {
  if (ready.value) return sendAttached();
  const text = draft.value;
  const key = chatKey.value;
  if (!text.trim() || !props.canSend || sending.value) return;
  sending.value = true;
  draft.value = "";
  const sent = await props.send(text).catch(() => false);
  if (!sent && !drafts.value[key]) drafts.value[key] = text;
  sending.value = false;
}

function sendGif(url: string) {
  if (!props.canSend) return;
  void props.send(url);
  showPicker.value = false;
}

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_PX = 1280;
// Screenshots are mostly small text, so they keep more pixels than a photo.
const MAX_PASTE_BYTES = 30 * 1024 * 1024;
const MAX_PASTE_PX = 1920;
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);

// Downscale and re-encode as WebP so uploads stay small; the .webp URL is shown as an image.
async function toWebp(file: File, maxPx: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not process the image.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", quality));
  if (!blob) throw new Error("Could not process the image.");
  return { blob, w: canvas.width, h: canvas.height };
}

// While a photo uploads, a dimmed preview bubble with a spinner sits at the bottom of the thread.
// It is spaced as the real message will be: wider when it starts a run.
const pendingFirst = computed(() => {
  const last = items.value[items.value.length - 1]?.m;
  return !last?.mine || Date.now() - Date.parse(last.created_at) > RUN_GAP_MS;
});
const pending = ref<{ chat: string; url: string; w: number; h: number; words: string; sent?: string } | null>(null);
// It gives way to the real bubble the moment that one is in the thread, while the send is still finishing.
const showPending = computed(() => pending.value?.chat === chatKey.value && !props.messages.some((m) => m.message === pending.value?.sent));
// Same sizing rule MessageContent uses for photos, so the placeholder and the final bubble match.
const photoBoxStyle = photoBox;
function clearPending() {
  if (!pending.value || uploading.value) return;
  if (!pending.value.sent) URL.revokeObjectURL(pending.value.url); // a sent picture's bubble still shows it
  pending.value = null;
}
watch(() => items.value[items.value.length - 1]?.m.key, clearPending);

function choosePhoto(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !props.canSend) return;
  if (!file.type.startsWith("image/")) return emit("error", "Please choose an image file.");
  if (file.size > MAX_PHOTO_BYTES) return emit("error", "Photo must be 10 MB or smaller.");
  attach(file, MAX_PHOTO_PX, 0.85);
}

// Shrinks, uploads and sends a picture with its words. Resolves to false when it did not go out.
async function sendImage({ file, maxPx, quality }: Attachment, words: string): Promise<boolean> {
  const chat = chatKey.value;
  const send = props.addressed();
  uploading.value = true;
  let delivered = false;
  try {
    const { blob, w, h } = await toWebp(file, maxPx, quality);
    const preview = URL.createObjectURL(blob);
    pending.value = { chat, url: preview, w, h, words };
    toBottom();
    const path = `${props.me.id}/${Date.now()}.webp`;
    const { error } = await supabase.storage.from("chat-images").upload(path, blob, { contentType: "image/webp", cacheControl: "31536000" });
    if (error) throw error;
    // The size rides along in the URL fragment so every viewer can reserve the right space before it loads.
    const url = `${supabase.storage.from("chat-images").getPublicUrl(path).data.publicUrl}#${w}x${h}`;
    localCopies.set(url, preview);
    const message = withCaption(url, words);
    pending.value.sent = message;
    delivered = await send(message);
    if (!delivered) {
      localCopies.delete(url);
      pending.value.sent = undefined;
    }
    return delivered;
  } catch (err) {
    emit("error", err instanceof Error ? err.message : "Could not upload the photo.");
    return false;
  } finally {
    uploading.value = false;
    // Nothing to wait for after a failure; otherwise the preview is dropped once the message is surely in.
    if (!delivered) clearPending();
    else setTimeout(clearPending, 4000);
  }
}

// A chosen or pasted picture waits above the message box, so words can go with it, until Enter sends both.
// One per chat, like the drafts.
type Attachment = { file: File; url: string; maxPx: number; quality: number };
const attachments = ref<Record<string, Attachment>>({});
const inFlight = ref<Attachment | null>(null);
// The one that can still be sent or removed in this chat.
const ready = computed(() => {
  const a = attachments.value[chatKey.value];
  return a && a !== inFlight.value ? a : null;
});
function detach(chat: string) {
  const a = attachments.value[chat];
  if (!a) return;
  URL.revokeObjectURL(a.url);
  delete attachments.value[chat];
}
function attach(file: File, maxPx: number, quality: number) {
  detach(chatKey.value);
  attachments.value[chatKey.value] = { file, url: URL.createObjectURL(file), maxPx, quality };
  showPicker.value = false;
  if (atBottom.value) toBottom(); // the preview takes room from the thread
  nextTick(() => messageInput.value?.focus());
}
async function sendAttached() {
  const chat = chatKey.value;
  const a = ready.value;
  if (!a || !props.canSend || uploading.value) return;
  const words = draft.value.trim();
  if (words.length > CAPTION_MAX) return emit("error", `A message with a photo can be ${CAPTION_MAX} characters at most.`);
  inFlight.value = a;
  draft.value = ""; // it goes with the photo
  const sent = await sendImage(a, words);
  inFlight.value = null;
  // A send that failed leaves both there, to try again. A newer picture or draft is left alone.
  if (!sent) {
    if (!drafts.value[chat]) drafts.value[chat] = words;
  } else if (attachments.value[chat] === a) detach(chat);
}

const messageInput = ref<HTMLInputElement | null>(null);
function onPaste(e: ClipboardEvent) {
  const data = e.clipboardData;
  // Copying from Excel or Word puts a picture on the clipboard next to the text: the text wins.
  if (!data || data.getData("text/plain")) return;
  const file = [...data.files].find((f) => f.type.startsWith("image/"));
  if (!file) return;
  // Only into the message box, or with the cursor nowhere in particular, and not behind a panel.
  const target = e.target as HTMLElement;
  if (showInfo.value || infoMsg.value || document.querySelector("[aria-modal=true]")) return;
  if (target !== messageInput.value && target.closest("input, textarea, [contenteditable]")) return;
  e.preventDefault();
  if (!props.canSend) return emit("error", placeholder.value);
  if (file.size > MAX_PASTE_BYTES) return emit("error", "Screenshot must be 30 MB or smaller.");
  attach(file, MAX_PASTE_PX, 0.9);
}
// Listen only while this screen is showing: it stays alive behind the Manage tab.
const shown = ref(true);
const listenForPaste = () => { shown.value = true; document.addEventListener("paste", onPaste); };
const stopListening = () => { shown.value = false; document.removeEventListener("paste", onPaste); };
onMounted(listenForPaste);
onActivated(listenForPaste);
onDeactivated(stopListening);
onBeforeUnmount(() => {
  stopListening();
  for (const chat of Object.keys(attachments.value)) detach(chat);
});

function toBottom() {
  atBottom.value = true;
  hasNew.value = false;
  nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; });
}
// Whether the user is at (or near) the newest message. Tracked on scroll so a GIF finishing
// its load can keep the view pinned to the bottom, instead of leaving a gap below.
const atBottom = ref(true);
// Something arrived below while the user was reading further up.
const hasNew = ref(false);
function updateAtBottom() {
  const el = scroller.value;
  if (el) atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (atBottom.value) hasNew.value = false;
}
function onMediaLoad() {
  if (atBottom.value) toBottom();
}
// Follow the newest message: new sends, incoming replies and the first history load. The list is
// capped, so compare the newest key; its length stays the same once the cap is reached.
// Pressing "Load earlier messages" adds rows ABOVE the current ones: keep what the user was reading in
// place instead of jumping to the bottom.
let earlierH = 0, earlierTop = 0;
function loadEarlier() {
  const el = scroller.value;
  if (el) { earlierH = el.scrollHeight; earlierTop = el.scrollTop; }
  emit("earlier");
}
watch(() => [chatKey.value, items.value.length, items.value[0]?.m.key, items.value[items.value.length - 1]?.m.key] as const,
  ([chat, len, first, last], [oldChat, oldLen, oldFirst, oldLast]) => {
    if (chat !== oldChat) return; // opening another chat has its own handling below
    if (len > oldLen && first !== oldFirst && last === oldLast) {
      nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight - earlierH + earlierTop; });
    } else if (last !== oldLast) {
      if (atBottom.value || items.value[items.value.length - 1]?.m.mine) toBottom();
      else hasNew.value = true;
    }
  });
watch(() => [props.user?.id, props.group?.id], () => { infoKey.value = null; showInfo.value = false; toBottom(); }, { immediate: true });

// Pressing anywhere outside the emoji/GIF panel (and its button) closes it. The button is excluded so
// its own click handler still works.
const pickerPanel = ref<HTMLElement | null>(null);
const pickerToggle = ref<HTMLElement | null>(null);
function onOutsidePress(e: PointerEvent) {
  const t = e.target as Node;
  if (![pickerPanel, pickerToggle].some((r) => r.value?.contains(t))) showPicker.value = false;
}
useEscape(() => showPicker.value, () => { showPicker.value = false; });
useEscape(() => shown.value && !!ready.value, () => detach(chatKey.value));
onMounted(() => document.addEventListener("pointerdown", onOutsidePress));
onBeforeUnmount(() => document.removeEventListener("pointerdown", onOutsidePress));
</script>

<template>
  <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- Header and chat wallpaper. The info panel is confined to this area, so it covers the
         header but stops above the quick shouts. -->
    <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <header class="shrink-0 border-b border-line bg-surface">
        <!-- The whole avatar + name + status block is one button that opens the group or person panel. -->
        <button type="button" :title="user ? 'Contact info' : 'Group info'"
          class="flex h-bar w-full items-center gap-2.5 px-3 text-left hover:bg-slate-100" @click="showInfo = true">
          <UserAvatar v-if="user" :user="user" size-class="h-8 w-8" />
          <GroupAvatar v-else-if="group" :group="group" size-class="h-8 w-8" />
          <h2 class="truncate text-base font-semibold">{{ user?.full_name ?? group?.name }}</h2>
          <span class="shrink-0 text-xs" :class="isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-muted'">{{ subtitle }}</span>
        </button>
      </header>

      <div ref="scroller" v-keep-scroll.end data-thread class="min-h-0 flex-1 overflow-auto wallpaper px-[clamp(1.75rem,5%,4rem)] pb-3 pt-1"
        @scroll="updateAtBottom" @load.capture="onMediaLoad">
        <div v-if="canEarlier" class="flex justify-center pt-2">
          <button type="button" :disabled="loadingEarlier" @click="loadEarlier"
            class="rounded-full bg-surface px-3 py-1 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-100 disabled:opacity-50">
            {{ loadingEarlier ? "Loading…" : "Load earlier messages" }}
          </button>
        </div>
        <LoadingRows v-if="loading && !items.length" :rows="4" />
        <div v-else-if="!items.length && !showPending" class="flex h-full items-center justify-center">
          <EmptyState :icon="MegaphoneIcon" title="No shouts yet" :hint="canSend ? 'Type a message below or use a quick shout.' : undefined" />
        </div>
        <template v-for="{ m, sep, first, last } in items" :key="m.key">
          <div v-if="sep" class="mt-2 flex justify-center">
            <span class="rounded-lg bg-surface/90 px-3 py-1 text-2xs font-medium uppercase text-slate-500 shadow-sm">{{ sep }}</span>
          </div>
          <MessageBubble :msg="m" :first="first" :last="last" :sender-name="!m.mine && group ? nameOf(m.sender_id) : ''" @info="infoKey = m.key" />
        </template>
        <!-- Photo being uploaded: sized to the image, dimmed, with a spinner. -->
        <div v-if="pending && showPending" class="flex flex-col items-end" :class="pendingFirst ? 'mt-2' : 'mt-0.5'">
          <div class="relative max-w-[min(85%,32rem)] rounded-2xl bubble-mine px-2.5 pb-1.5 pt-2.5 shadow-sm" :class="pendingFirst ? 'rounded-tr-none' : 'rounded-tr-md'">
            <span v-if="pendingFirst" aria-hidden="true" class="absolute -right-2 top-0 h-3 w-[calc(0.5rem+1px)] bubble-mine [clip-path:polygon(0_0,100%_0,0_100%)]" />
            <div class="relative overflow-hidden rounded-md" :style="photoBoxStyle(pending.w, pending.h)">
              <img :src="pending.url" alt="" class="h-full w-full object-contain opacity-50" />
              <div class="absolute inset-0 flex items-center justify-center">
                <span class="h-8 w-8 animate-spin rounded-full border-[3px] border-white border-t-emerald-600 shadow"></span>
              </div>
            </div>
            <div class="mt-1.5 flex flex-wrap items-end justify-end gap-x-2">
              <p v-if="pending.words" class="mr-auto min-w-0 whitespace-pre-wrap text-sm text-slate-900 [overflow-wrap:anywhere]">{{ pending.words }}</p>
              <span class="text-xs text-slate-500">Uploading…</span>
            </div>
          </div>
        </div>
      </div>
      <button v-if="hasNew" type="button" @click="toBottom"
        class="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-on-accent shadow-lg hover:brightness-110">
        New messages<ArrowDown class="h-3.5 w-3.5" />
      </button>
    </div>

    <div class="relative shrink-0 border-t border-line bg-slate-100">
      <QuickShouts :me="me" :disabled="!canSend" @send="(t) => send(t)" @error="(m) => emit('error', m)" />

      <div v-if="ready" data-attachment class="flex items-center gap-2.5 px-3 pt-2">
        <img :src="ready.url" alt="Photo to send" class="h-16 max-w-40 rounded-md border border-line bg-surface object-contain" />
        <p class="min-w-0 flex-1 text-xs text-ink-muted" role="status">
          <span class="block text-sm font-medium text-ink">Photo ready</span>
          {{ !canSend ? placeholder : draft.trim() ? "Press Enter to send it with your message." : "Add a message below, or just press Enter." }}
        </p>
        <button type="button" aria-label="Remove photo" title="Remove (Esc)" @click="detach(chatKey)"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface hover:text-ink">
          <X class="h-4 w-4" />
        </button>
      </div>

      <form class="relative z-10 flex items-center gap-1.5 px-3 py-2" @submit.prevent="submit">
        <Transition name="picker-rise">
          <div v-show="showPicker" ref="pickerPanel" class="absolute bottom-full left-3 right-3 z-20 mb-2 rounded-xl shadow-xl">
            <EmojiGifPicker @emoji="(e) => (draft = clampShout(draft + e))" @gif="sendGif" />
          </div>
        </Transition>
        <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="choosePhoto" />
        <button type="button" aria-label="Send photo" title="Send photo. Chat photos are cleared every Friday night" :disabled="uploading || !canSend"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-40"
          @click="showPicker = false; fileInput?.click()">
          <ImagePlus class="h-4 w-4" />
        </button>
        <button ref="pickerToggle" type="button" aria-label="Emoji and GIFs" title="Emoji and GIFs" :disabled="!canSend" :aria-expanded="showPicker"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40"
          :class="showPicker ? 'bg-slate-200 text-ink' : 'text-ink-muted hover:bg-surface hover:text-ink'"
          @click="showPicker = !showPicker">
          <Smile class="h-4 w-4" />
        </button>
        <div class="relative flex-1">
          <input ref="messageInput" v-model="draft" @input="draft = clampShout(draft)" :disabled="!canSend" :placeholder="placeholder" aria-label="Message"
            class="h-control w-full rounded-full border border-line bg-surface pl-3.5 text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
            :class="nearLimit ? 'pr-16' : 'pr-3.5'" />
          <span v-if="nearLimit" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-2xs tabular-nums"
            :class="draft.length >= limit ? 'font-semibold text-red-600 dark:text-red-400' : 'text-ink-muted'">
            {{ draft.length }}/{{ limit }}
          </span>
        </div>
        <button :disabled="(!draft.trim() && !ready) || !canSend || sending || (!!ready && uploading)" :aria-busy="sending"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-on-accent hover:brightness-110 disabled:opacity-40" title="Send" aria-label="Send">
          <span v-if="sending" class="block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          <Send v-else class="h-4 w-4" />
        </button>
      </form>
    </div>

    <!-- Who this chat is with: one person's profile, or the group's members split into online and offline. -->
    <Transition name="side-panel">
      <UserInfoPanel v-if="showInfo && user" :user="user" :online="online.has(user.id)" :can-mute="me.role === 'developer' && !!user.org_name" @close="showInfo = false" />
      <GroupMembersPanel v-else-if="showInfo && group" :group="group" :me="me" :people="people" :online="online"
        @close="showInfo = false" @photo="(url) => emit('groupPhoto', group!.id, url)" @rename="(name) => emit('groupRename', group!.id, name)" />
    </Transition>

    <!-- Overlays the whole chat (header, messages, quick shouts, custom message). -->
    <Transition name="side-panel">
      <MessageInfo v-if="infoMsg" :msg="infoMsg" :people="people" :group-members="group?.members" @close="infoKey = null" />
    </Transition>
  </div>
</template>

<style>
.picker-rise-enter-active, .picker-rise-leave-active { transition: transform 0.25s ease, opacity 0.25s ease; }
.picker-rise-enter-from, .picker-rise-leave-to { transform: translateY(100%); opacity: 0; }
</style>
