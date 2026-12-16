<script setup lang="ts">
// Choosing an organization's logo: one for light mode and, if wanted, another for dark mode, each previewed
// on that mode's background. Used by the banner (the creator) and by Organizations > Settings (the developer).
import { computed, reactive, ref, watch } from "vue";
import AppButton from "../ui/AppButton.vue";
import AppDialog from "../ui/AppDialog.vue";
import { logoUrl, saveLogo, toLogoImage } from "../../lib/orgLogo";

const props = defineProps<{ open: boolean; orgId: string; light?: string | null; dark?: string | null }>();
const emit = defineEmits<{ close: []; saved: [change: { logo_path?: string | null; logo_dark_path?: string | null }] }>();

// The real backgrounds of both modes, whichever one is on now.
const SLOTS = [
  { key: "light", label: "Light mode", back: "#ffffff", ink: "#55637a" },
  { key: "dark", label: "Dark mode (optional)", back: "#182227", ink: "#a2b0b7" },
] as const;
type Key = (typeof SLOTS)[number]["key"];

// What is about to change: undefined leaves it, null removes it.
type Pending = { image: Blob; url: string } | null | undefined;
const pending = reactive<Record<Key, Pending>>({ light: undefined, dark: undefined });
const problem = ref("");
const busy = ref(false);
const current = (key: Key) => (key === "light" ? props.light : props.dark);
const shown = (key: Key) => (pending[key] === undefined ? logoUrl(current(key)) : pending[key]?.url ?? "");
const changed = computed(() => pending.light !== undefined || pending.dark !== undefined);

function set(key: Key, next: Pending) {
  const was = pending[key];
  if (was) URL.revokeObjectURL(was.url);
  pending[key] = next;
}
watch(() => props.open, () => { set("light", undefined); set("dark", undefined); problem.value = ""; });

async function take(key: Key, file: File | undefined) {
  if (!file || busy.value || (key === "dark" && !shown("light"))) return;
  problem.value = "";
  try {
    const image = await toLogoImage(file);
    set(key, { image, url: URL.createObjectURL(image) });
  } catch (e) {
    problem.value = e instanceof Error ? e.message : "That image could not be read.";
  }
}
function pick(key: Key, e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  void take(key, file);
}
function remove(key: Key) {
  set(key, current(key) ? null : undefined);
  // The dark one only stands in for the light one: it goes with it.
  if (key === "light") remove("dark");
}

async function save() {
  busy.value = true;
  problem.value = "";
  try {
    for (const { key } of SLOTS) {
      const next = pending[key];
      if (next === undefined) continue;
      const path = await saveLogo(props.orgId, key === "dark", next?.image ?? null, current(key));
      emit("saved", key === "dark" ? { logo_dark_path: path } : { logo_path: path });
      set(key, undefined);
    }
    emit("close");
  } catch (e) {
    problem.value = e instanceof Error ? e.message : "Could not save the logo.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppDialog :open="open" title="Company logo" size="lg" @close="emit('close')">
    <p class="text-sm text-ink-muted">Everyone in the organization sees it at the top of the app. SVG or PNG with a transparent background; wide logos look best.</p>
    <div class="mt-4 grid grid-cols-2 gap-3">
      <div v-for="s in SLOTS" :key="s.key" :data-slot="s.key" class="min-w-0">
        <p class="text-sm font-medium">{{ s.label }}</p>
        <div data-drop class="mt-1.5 flex h-28 items-center justify-center rounded-lg border border-line px-3" :style="{ background: s.back }"
          @dragover.prevent @drop.prevent="take(s.key, $event.dataTransfer?.files[0])">
          <img v-if="shown(s.key)" :src="shown(s.key)" :alt="`${s.label} logo`" class="max-h-14 max-w-full object-contain" />
          <!-- No dark one: the light one on a white card, as it will look. -->
          <span v-else-if="s.key === 'dark' && shown('light')" class="flex max-w-full rounded-lg bg-paper px-3 py-1.5">
            <img :src="shown('light')" alt="Light logo on a white card" class="max-h-11 max-w-full object-contain" />
          </span>
          <span v-else class="text-xs" :style="{ color: s.ink }">Drop a file here</span>
        </div>
        <div class="mt-2 flex items-center gap-2">
          <label class="contents">
            <input type="file" accept=".svg,.png,.jpg,.jpeg,.webp" class="hidden" :disabled="s.key === 'dark' && !shown('light')" :aria-label="`${s.label} file`" @change="pick(s.key, $event)" />
            <AppButton variant="secondary" size="sm" :disabled="s.key === 'dark' && !shown('light')"
              @click="($event.currentTarget as HTMLElement).parentElement!.querySelector('input')!.click()">Choose file</AppButton>
          </label>
          <AppButton v-if="shown(s.key)" variant="ghost" size="sm" @click="remove(s.key)">Remove</AppButton>
        </div>
      </div>
    </div>
    <p v-if="problem" role="alert" class="mt-3 text-sm text-red-600 dark:text-red-400">{{ problem }}</p>
    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">Cancel</AppButton>
      <AppButton :loading="busy" :disabled="!changed" @click="save">Save</AppButton>
    </template>
  </AppDialog>
</template>
