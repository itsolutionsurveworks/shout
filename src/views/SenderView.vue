<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, toRef, watch } from "vue";
import EmptyState from "../components/ui/EmptyState.vue";
import ShoutMark from "../components/ui/ShoutMark.vue";
import { supabase, type Notification, type Profile } from "../lib/supabase";
import { onlineIds } from "../lib/presence";
import { onRefresh } from "../lib/refresh";
import { directoryFailed, directoryLoading, groups as directoryGroups, mergeGroup, people as directoryPeople } from "../lib/directory";
import { PAGE, useThread, type ChatGroup, type ChatTarget } from "../lib/thread";
import ChatList from "../components/ChatList.vue";
import ChatThread from "../components/ChatThread.vue";
import ResizeEdge from "../components/ui/ResizeEdge.vue";
import AppToast from "../components/ui/AppToast.vue";
import { useToast } from "../lib/toast";
import { addOutsiders, cardPerson, chatRequest, loadOutsiders, outsiders, supportCards } from "../lib/outside";

const props = defineProps<{ me: Profile }>();

// The width of the chat list, chosen by dragging its edge. Kept on this computer, outside the data cache.
const LIST = { min: 230, max: 400, start: 290 };
const LIST_KEY = "oas-list-width";
const listWidth = ref(Math.min(LIST.max, Math.max(LIST.min, Number(localStorage.getItem(LIST_KEY)) || LIST.start)));
watch(listWidth, (width) => localStorage.setItem(LIST_KEY, String(width)));

// People and groups come from the shared live directory (src/lib/directory.ts): they change on screen the
// moment someone is added, removed, renamed or deactivated, with no refresh. You never appear in your own list.
// Plain senders can message people 1:1 but have no access to groups or group shouts.
const canUseGroups = computed(() => props.me.role !== "sender");
const people = computed(() => directoryPeople.value.filter((u) => u.id !== props.me.id && !u.disabled));
const isDev = computed(() => props.me.role === "developer");
const colleagues = computed(() => new Set(directoryPeople.value.map((u) => u.id)));
const groups = computed<ChatGroup[]>(() => directoryGroups.value.map((g) => ({
  id: g.id,
  name: g.name,
  avatar_url: g.avatar_url,
  // The creator or a member may change the photo.
  can_edit_photo: g.created_by === props.me.id || g.members.includes(props.me.id),
  // You can't shout yourself, so you're never a recipient of your own group shout.
  members: g.members.filter((id) => id !== props.me.id),
})));
const target = ref<ChatTarget | null>(null);
// Placeholders show only until the first load ends, and only when nothing is saved yet.
const peopleLoading = directoryLoading;
const peopleFailed = directoryFailed;
const { toast, show: showToast } = useToast();
const thread = useThread(toRef(() => props.me.id), () => canUseGroups.value);

// Developers, as everyone else knows them: their own entry when they are a colleague, their card when not.
// The first is "Shout support", pinned at the top of the list.
const supporters = computed<Profile[]>(() => (isDev.value ? [] : supportCards.value
  .filter((c) => c.id !== props.me.id)
  .map((c) => directoryPeople.value.find((u) => u.id === c.id) ?? cardPerson(c))));
const pinned = computed(() => supporters.value[0] ?? null);
// Everyone I have exchanged a one-to-one shout with.
const partners = computed(() => {
  const ids = new Set<string>();
  for (const n of Object.values(thread.rows.value)) if (!n.group_id) ids.add(n.sender_id === props.me.id ? n.recipient_id : n.sender_id);
  ids.delete(props.me.id);
  return ids;
});
// The person picked with "Shout" in Organizations, listed before there is any history with them.
const asked = ref<string | null>(null);
// People outside my organization who are in the list: for a developer, everyone they have a conversation
// with; for anyone else, only a second developer who has written to them.
const outside = computed<Profile[]>(() => (isDev.value
  ? outsiders.value.filter((u) => partners.value.has(u.id) || u.id === asked.value)
  : supporters.value.slice(1).filter((u) => partners.value.has(u.id)))
  .filter((u) => u.id !== props.me.id && !colleagues.value.has(u.id)));
// A developer looks those up, so their names and organizations are current and deleted accounts are
// noticed: each once, and all again on coming back to this screen and on Refresh.
const looked = new Set<string>();
async function lookUp() {
  if (!isDev.value || directoryLoading.value) return;
  const ids = [...partners.value, ...(asked.value ? [asked.value] : [])].filter((id) => !colleagues.value.has(id) && !looked.has(id));
  ids.forEach((id) => looked.add(id));
  thread.forget(await loadOutsiders(props.me.id, ids));
}
function lookAgain() {
  looked.clear();
  return lookUp();
}
watch([partners, directoryLoading], () => void lookUp(), { immediate: true });
const listed = computed(() => [...people.value.filter((u) => u.id !== pinned.value?.id), ...outside.value]);
const everyone = computed(() => [...people.value, ...supporters.value.filter((s) => !colleagues.value.has(s.id)),
  ...outside.value.filter((o) => !supporters.value.some((s) => s.id === o.id))]);
// Support, and conversations across organizations, do not need the other person to be online.
const anytime = computed(() => new Set([...supporters.value, ...outside.value].map((u) => u.id)));
watch(chatRequest, (person) => {
  if (!person) return;
  if (!colleagues.value.has(person.id)) { addOutsiders([person]); asked.value = person.id; }
  target.value = { kind: "user", id: person.id };
  chatRequest.value = null;
}, { immediate: true });

const user = computed(() => (target.value?.kind === "user" ? everyone.value.find((u) => u.id === target.value!.id) ?? null : null));
const group = computed(() => (target.value?.kind === "group" ? groups.value.find((g) => g.id === target.value!.id) ?? null : null));
// Shouts only go to people who are online right now (see `anytime` for the exceptions).
const recipients = computed(() => {
  if (user.value && anytime.value.has(user.value.id)) return [user.value];
  const list = user.value ? [user.value] : people.value.filter((u) => group.value?.members.includes(u.id));
  return list.filter((u) => onlineIds.value.has(u.id));
});
const canSend = computed(() => recipients.value.length > 0);
// Only the newest PAGE messages of a conversation are shown; "Load earlier messages" widens the window
// (from the local cache first, then from the server) so nobody scrolls through unlimited history.
const visible = ref(PAGE);
watch(target, () => { visible.value = PAGE; });
const allMessages = computed(() => thread.forTarget(target.value));
const messages = computed(() => allMessages.value.slice(-visible.value));
const canEarlier = computed(() => allMessages.value.length > messages.value.length || thread.canLoadEarlier(target.value));
async function showEarlier() {
  visible.value += PAGE;
  if (allMessages.value.length < visible.value && target.value) {
    try { await thread.loadEarlier(target.value); } catch (e) { showToast(e instanceof Error ? e.message : "Could not load earlier messages."); }
  }
}

// Resolves to false when the shout did not go out, so the composer can give the typed text back.
// Who receives it is read here, before anything is awaited: switching chats must not change that.
function addressed() {
  const list = recipients.value;
  const group_id = group.value?.id ?? null;
  return (message: string) => deliver(list, group_id, message);
}
const send = (message: string) => addressed()(message);
async function deliver(list: Profile[], group_id: string | null, message: string): Promise<boolean> {
  const text = message.trim();
  const fail = (why: string, tone?: "warn") => {
    showToast(why, { tone, ms: 5000 });
    return false;
  };
  if (!list.length) return fail("No one is online to receive this shout.");
  if (!text) return false;
  // Without a valid session the insert goes out as anonymous and RLS rejects it.
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return fail("Your session has expired. Please sign out and sign in again.");

  const batch_id = crypto.randomUUID();
  const { data, error } = await supabase
    .from("notifications")
    .insert(list.map((u) => ({ sender_id: props.me.id, recipient_id: u.id, message: text, batch_id, group_id })))
    .select();
  if (error) {
    // Rate limit from supabase/shout_rate_limit.sql: lasts as long as the 5-second window.
    if (error.message.includes("Spam Detected")) {
      const toSupport = !group_id && !colleagues.value.has(list[0].id) && supporters.value.some((s) => s.id === list[0].id);
      return fail(toSupport ? "Please wait a minute before writing to support again." : "Spam Detected, wait a few seconds.", "warn");
    }
    const hint = error.code === "42501" ? " (session expired? sign out and back in)" : "";
    return fail(`Failed: ${error.message}${hint}`);
  }
  for (const n of (data ?? []) as Notification[]) thread.merge(n);
  return true;
}

// Refresh button: reload sent history (KeepAlive: only while shown). People and groups are reloaded by the
// shared directory, which also keeps them live between refreshes.
let offRefresh: (() => void) | null = null;
let shownBefore = false; // the first showing is covered by the lookup above
onActivated(() => {
  if (shownBefore) void lookAgain();
  shownBefore = true;
  offRefresh = onRefresh(() => Promise.all([thread.load(), lookAgain()]));
});
onDeactivated(() => offRefresh?.());

onMounted(() => { thread.start(); });
onUnmounted(() => {
  offRefresh?.();
  thread.stop();
});
</script>

<template>
  <!-- WhatsApp Web layout: chat list on the left, conversation on the right. -->
  <div class="flex min-h-0 min-w-0 flex-1 bg-surface">
    <section class="relative flex shrink-0 flex-col border-r border-line" :style="{ width: `${listWidth}px` }">
      <ChatList :people="listed" :pinned="pinned" :anytime="anytime" :groups="canUseGroups ? groups : []" :show-groups="canUseGroups" :online="onlineIds" :selected="target"
        :for-target="thread.forTarget" :loading="peopleLoading" :failed="peopleFailed" @select="target = $event" />
      <ResizeEdge v-model="listWidth" v-bind="LIST" label="Resize the list" />
    </section>

    <ChatThread v-if="user || group" :me="me" :user="user" :group="group" :people="everyone" :online="onlineIds" :support="pinned?.id"
      :messages="messages" :can-send="canSend" :can-earlier="canEarlier" :loading-earlier="thread.loadingEarlier.value" :loading="!thread.loaded.value" :send="send" :addressed="addressed"
      @earlier="showEarlier" @error="showToast"
      @group-photo="(id, url) => mergeGroup({ id, avatar_url: url })"
      @group-rename="(id, name) => mergeGroup({ id, name })" />
    <section v-else class="flex flex-1 flex-col items-center justify-center bg-slate-50">
      <EmptyState :icon="ShoutMark" large title="Shout"
        :hint="`Pick a person${canUseGroups ? ' or group' : ''} to send a shout and see when it's delivered and seen.`" />
    </section>

    <AppToast :toast="toast" />
  </div>
</template>
