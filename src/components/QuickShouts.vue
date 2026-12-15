<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Check, Pencil, Plus, Trash2, X } from "lucide-vue-next";
import { supabase, type Profile, type QuickShout } from "../lib/supabase";
import { onRefresh } from "../lib/refresh";
import { cached, isFresh, markFetched, MINUTES } from "../lib/cache";
import { QUICK_MAX } from "../lib/limits";
import { useEscape } from "../lib/dismiss";

// One row of one-tap shouts above the message box, plus the card for editing them.
const props = defineProps<{ me: Profile; disabled?: boolean }>();
const emit = defineEmits<{ send: [text: string]; error: [message: string] }>();

// Used once, to seed a brand-new account so the list isn't empty on first use.
const DEFAULTS = ["Please come to Office 3", "Call Ext. 102", "Please come to my desk"];

// Cached per user, so the saved shouts appear at once; the fresh list replaces them when it arrives.
const items = cached<QuickShout[]>(`quick:${props.me.id}`, []);
const draft = ref("");
const editingId = ref<string | null>(null);
const editText = ref("");
const loaded = ref(items.value.length > 0);
const manage = ref(false);

// One quick shout per 5 seconds: all chips are disabled while the bar above them runs out.
const QUICK_COOLDOWN_MS = 5000;
const sentId = ref<string | null>(null);
const cooling = computed(() => sentId.value !== null);
let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
function sendQuick(q: QuickShout) {
  if (props.disabled || cooling.value) return;
  sentId.value = q.id;
  emit("send", q.text);
  clearTimeout(cooldownTimer);
  cooldownTimer = setTimeout(() => (sentId.value = null), QUICK_COOLDOWN_MS);
}

// The row scrolls sideways. A fade marks the side with more, and the mouse wheel moves it.
const row = ref<HTMLElement | null>(null);
const moreLeft = ref(false);
const moreRight = ref(false);
function measure() {
  const el = row.value;
  if (!el) return;
  moreLeft.value = el.scrollLeft > 1;
  moreRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}
function onWheel(e: WheelEvent) {
  const el = row.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  e.preventDefault();
  el.scrollLeft += e.deltaY || e.deltaX;
}
watch(items, () => nextTick(measure), { deep: true });

// The editing card closes on Escape or a press anywhere else.
const root = ref<HTMLElement | null>(null);
function closeEditor() {
  manage.value = false;
  editingId.value = null;
}
useEscape(() => manage.value, closeEditor);
const onOutsidePress = (e: PointerEvent) => {
  if (manage.value && !root.value?.contains(e.target as Node)) closeEditor();
};

async function load() {
  const { data, error } = await supabase
    .from("quick_shouts")
    .select("*")
    .eq("owner_id", props.me.id)
    .order("created_at");
  if (error) return emit("error", error.message);
  // The defaults are added once per account. The flag is kept on the account itself, so a list the
  // user emptied stays empty on every computer.
  const { data: auth } = await supabase.auth.getSession();
  const seeded = !!auth.session?.user.user_metadata?.quick_seeded;
  let list = data as QuickShout[];
  if (!list.length && !seeded) {
    const added = await supabase
      .from("quick_shouts")
      .insert(DEFAULTS.map((text) => ({ owner_id: props.me.id, text })))
      .select();
    if (added.error) return emit("error", added.error.message);
    list = added.data as QuickShout[];
  }
  if (!seeded) {
    supabase.auth.updateUser({ data: { quick_seeded: true } })
      .then(({ error }) => error && console.warn("Could not save the quick shout flag", error.message));
  }
  items.value = list;
  markFetched(`quick:${props.me.id}`);
  loaded.value = true;
}

async function add() {
  const text = draft.value.trim();
  if (!text) return;
  const { data, error } = await supabase
    .from("quick_shouts")
    .insert({ owner_id: props.me.id, text })
    .select()
    .single();
  if (error) return emit("error", error.message);
  items.value.push(data as QuickShout);
  draft.value = "";
}

function startEdit(q: QuickShout) {
  editingId.value = q.id;
  editText.value = q.text;
}

async function saveEdit(q: QuickShout) {
  const text = editText.value.trim();
  if (!text) return;
  const { data, error } = await supabase
    .from("quick_shouts")
    .update({ text })
    .eq("id", q.id)
    .select()
    .single();
  if (error) return emit("error", error.message);
  const i = items.value.findIndex((x) => x.id === q.id);
  if (i !== -1) items.value[i] = data as QuickShout;
  editingId.value = null;
}

async function remove(q: QuickShout) {
  const { error } = await supabase.from("quick_shouts").delete().eq("id", q.id);
  if (error) return emit("error", error.message);
  items.value = items.value.filter((x) => x.id !== q.id);
}

// Quick shouts are part of the dashboard, so the refresh button reloads them too.
let offRefresh: (() => void) | null = null;
let resize: ResizeObserver | null = null;
onMounted(() => {
  // Only this user edits their list: reuse the cached copy for 6 hours (Refresh always fetches).
  if (!(items.value.length && isFresh(`quick:${props.me.id}`, 360 * MINUTES))) load();
  offRefresh = onRefresh(load);
  document.addEventListener("pointerdown", onOutsidePress);
  resize = new ResizeObserver(measure);
  if (row.value) resize.observe(row.value);
});
onUnmounted(() => {
  offRefresh?.();
  resize?.disconnect();
  document.removeEventListener("pointerdown", onOutsidePress);
  clearTimeout(cooldownTimer);
});
</script>

<template>
  <div ref="root" class="relative">
    <!-- Edit / delete / add -->
    <Transition name="picker-rise">
      <section v-if="manage" class="absolute bottom-full left-3 right-3 z-20 mb-2 rounded-xl border border-line bg-surface p-3 shadow-xl"
        aria-label="Edit quick shouts">
        <header class="mb-2 flex items-center justify-between">
          <h3 class="text-xs font-semibold">Quick shouts</h3>
          <button type="button" title="Done" aria-label="Done"
            class="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-slate-900"
            @click="closeEditor"><X class="h-4 w-4" /></button>
        </header>
        <p v-if="loaded && !items.length" class="mb-2 text-xs text-ink-muted">Nothing saved yet. Add your first one below.</p>
        <ul class="flex max-h-40 flex-col gap-1 overflow-auto">
          <li v-for="q in items" :key="q.id" class="flex items-center gap-1.5">
            <template v-if="editingId === q.id">
              <input v-model="editText" :maxlength="QUICK_MAX" autofocus aria-label="Quick shout text"
                class="min-w-0 flex-1 rounded-md border border-emerald-500 bg-surface px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                @keydown.enter.prevent="saveEdit(q)" @keydown.esc.stop="editingId = null" />
              <button type="button" :disabled="!editText.trim()" title="Save" aria-label="Save"
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-on-accent hover:bg-emerald-700 disabled:opacity-40"
                @click="saveEdit(q)"><Check class="h-3.5 w-3.5" /></button>
              <button type="button" title="Cancel" aria-label="Cancel"
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                @click="editingId = null"><X class="h-3.5 w-3.5" /></button>
            </template>
            <template v-else>
              <span class="min-w-0 flex-1 truncate rounded-md bg-surface-muted px-2.5 py-1.5 text-sm text-slate-700" :title="q.text">{{ q.text }}</span>
              <button type="button" title="Edit" aria-label="Edit"
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-slate-100 hover:text-slate-700"
                @click="startEdit(q)"><Pencil class="h-3.5 w-3.5" /></button>
              <button type="button" title="Delete" aria-label="Delete"
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-red-50 hover:text-red-600 dark:hover:text-red-400"
                @click="remove(q)"><Trash2 class="h-3.5 w-3.5" /></button>
            </template>
          </li>
        </ul>
        <form class="mt-2 flex gap-1.5" @submit.prevent="add">
          <input v-model="draft" :maxlength="QUICK_MAX" placeholder="New quick shout…" aria-label="New quick shout"
            class="min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
          <button :disabled="!draft.trim()" title="Add" aria-label="Add"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-on-accent shadow-sm hover:bg-emerald-700 disabled:opacity-40">
            <Plus class="h-4 w-4" />
          </button>
        </form>
      </section>
    </Transition>

    <span v-if="cooling" class="quick-cooldown absolute inset-x-0 top-0 h-0.5 origin-left bg-emerald-600" aria-hidden="true" />
    <div class="flex items-center gap-1.5 px-3 pt-2">
      <div class="relative min-w-0 flex-1">
        <div ref="row" class="flex min-h-8 items-center gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group" aria-label="Quick shouts" @wheel="onWheel" @scroll="measure">
          <button v-for="q in items" :key="q.id" type="button" :title="q.text" :disabled="disabled || cooling" @click="sendQuick(q)"
            class="max-w-[250px] shrink-0 truncate rounded-full border px-3 py-1 text-sm font-medium transition-colors active:scale-95 disabled:cursor-not-allowed"
            :class="sentId === q.id && !disabled ? 'border-emerald-600 bg-emerald-100 text-emerald-800 dark:text-emerald-400'
              : 'border-line bg-surface text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 dark:hover:text-emerald-400 disabled:opacity-50'">
            {{ q.text }}
          </button>
          <button v-if="loaded && !items.length" type="button" class="shrink-0 rounded-full border border-dashed border-slate-300 px-3 py-1 text-sm text-ink-muted hover:bg-surface"
            @click="manage = true">Add a quick shout</button>
        </div>
        <span v-if="moreLeft" class="pointer-events-none absolute inset-y-0 left-0 w-8 bg-linear-to-r from-slate-100" />
        <span v-if="moreRight" class="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-slate-100" />
      </div>
      <button type="button" title="Edit quick shouts" aria-label="Edit quick shouts" :aria-expanded="manage"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors"
        :class="manage ? 'bg-emerald-600 text-on-accent' : 'text-ink-muted hover:bg-surface hover:text-slate-900'"
        @click="manage ? closeEditor() : (manage = true)"><Pencil class="h-3.5 w-3.5" /></button>
    </div>
  </div>
</template>

<style scoped>
.quick-cooldown { animation: quick-cooldown 5s linear forwards; }
@keyframes quick-cooldown { to { transform: scaleX(0); } }
</style>
