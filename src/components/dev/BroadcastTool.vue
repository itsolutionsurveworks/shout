<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { supabase, type HeaderMessage } from "../../lib/supabase";
import { THEMES, THEME_KEYS, themeColors, type ThemeKey } from "../../lib/themes";
import { isDark } from "../../lib/appearance";
import AppButton from "../ui/AppButton.vue";

// The two things everyone sees: the message in the top bar and the app theme.
const props = defineProps<{ headerMessage: HeaderMessage | null; themeKey: ThemeKey }>();
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

type Result = { text: string; failed: boolean } | null;

// ---- Header message -----------------------------------------------------
const MESSAGE_MAX = 200;
const message = ref(props.headerMessage?.message ?? "");
const enabled = ref(props.headerMessage?.enabled ?? false);
const dirty = ref(false);
const saving = ref(false);
const headerResult = ref<Result>(null);
const preview = computed(() => message.value.trim());
const live = computed(() => enabled.value && preview.value.length > 0);

// The form follows the stored value (refresh, realtime) unless something here is not saved yet.
watch(() => props.headerMessage, (h) => {
  if (dirty.value) return;
  message.value = h?.message ?? "";
  enabled.value = h?.enabled ?? false;
});
function edited() {
  dirty.value = true;
  headerResult.value = null;
}

async function saveHeader() {
  const value: HeaderMessage = { message: preview.value, enabled: enabled.value };
  saving.value = true;
  headerResult.value = null;
  const { error } = await supabase.from("header_message").update(value).eq("id", 1);
  saving.value = false;
  if (error) return (headerResult.value = { text: error.message, failed: true });
  dirty.value = false;
  emit("headerSaved", value);
  headerResult.value = { text: "Saved", failed: false };
}

// ---- App theme ----------------------------------------------------------
// Stored in the app_theme table. App.vue applies it to everyone, live.
const draft = ref<ThemeKey>(props.themeKey);
const applying = ref(false);
const themeResult = ref<Result>(null);
watch(() => props.themeKey, (now, before) => { if (draft.value === before) draft.value = now; });

async function applyDraft() {
  const key = draft.value;
  applying.value = true;
  themeResult.value = null;
  const { error } = await supabase.from("app_theme")
    .update({ theme_key: key, updated_at: new Date().toISOString() }).eq("id", 1);
  applying.value = false;
  if (error) return (themeResult.value = { text: error.message, failed: true });
  emit("themeSaved", key);
  themeResult.value = { text: "Applied", failed: false };
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto">
    <div class="grid grid-cols-2 items-start gap-3 p-3">
      <form class="min-w-0 rounded-lg border border-line-soft bg-surface" @submit.prevent="saveHeader">
        <h2 class="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2 font-semibold">
          Header message <span class="font-mono text-xs font-normal text-amber-700 dark:text-amber-300">everyone sees this</span>
        </h2>
        <div class="space-y-3 p-3">
          <div class="flex h-control items-center justify-end rounded-md [background:var(--theme-header)] px-3" aria-label="Preview">
            <span class="hdr-fg-text min-w-0 flex-1 truncate text-right" :class="live ? 'text-slate-700' : 'italic text-slate-700 opacity-70'">
              {{ live ? preview : (enabled ? "Empty message" : "Hidden") }}
            </span>
          </div>
          <div>
            <label for="header-message" class="mb-1 flex justify-between text-ink-muted">
              Message <span class="font-mono text-2xs tabular-nums">{{ message.length }}/{{ MESSAGE_MAX }}</span>
            </label>
            <input id="header-message" v-model="message" :maxlength="MESSAGE_MAX" placeholder="Type a message…" class="dev-field" @input="edited" />
          </div>
          <label class="flex cursor-pointer items-center justify-between gap-4">
            <span>Show in header</span>
            <input v-model="enabled" type="checkbox" role="switch" class="peer sr-only" @change="edited" />
            <span class="relative h-5 w-9 shrink-0 rounded-full bg-slate-300 transition-colors peer-checked:bg-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-600">
              <span class="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform" :class="enabled ? 'translate-x-4' : ''" />
            </span>
          </label>
          <div class="flex items-center justify-end gap-3">
            <span role="status" class="mr-auto min-w-0 font-mono text-xs" :class="headerResult?.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ headerResult?.text }}</span>
            <AppButton type="submit" size="sm" :loading="saving">Save</AppButton>
          </div>
        </div>
      </form>

      <form class="min-w-0 rounded-lg border border-line-soft bg-surface" @submit.prevent="applyDraft">
        <h2 class="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2 font-semibold">
          Theme <span class="font-mono text-xs font-normal text-amber-700 dark:text-amber-300">everyone sees this</span>
        </h2>
        <div class="space-y-3 p-3">
          <fieldset class="grid grid-cols-2 gap-2">
            <legend class="sr-only">App theme</legend>
            <label v-for="k in THEME_KEYS" :key="k" class="min-w-0 cursor-pointer" :title="THEMES[k].preview">
              <input v-model="draft" type="radio" name="theme" :value="k" class="peer sr-only" />
              <span class="block overflow-hidden rounded-md border border-line peer-checked:border-emerald-600 peer-checked:ring-2 peer-checked:ring-emerald-600 peer-focus-visible:outline-2 peer-focus-visible:outline-white">
                <span class="flex h-6 items-center gap-1.5 px-2" :style="{ background: themeColors(k, isDark).header }">
                  <span v-if="THEMES[k].badge" aria-hidden="true">{{ THEMES[k].badge }}</span>
                  <span class="truncate font-semibold" :class="k === 'default' ? 'text-white' : 'text-slate-800'">{{ THEMES[k].label }}</span>
                </span>
                <span class="flex h-6 items-center justify-between px-2" :style="{ background: themeColors(k, isDark).background }">
                  <span class="h-1.5 w-8 rounded-full" :style="{ background: THEMES[k].accent }" />
                  <span v-if="k === themeKey" class="font-mono text-2xs text-slate-600">live</span>
                </span>
              </span>
            </label>
          </fieldset>
          <p class="text-ink-muted">{{ THEMES[draft].preview }}</p>
          <div class="flex items-center justify-end gap-3">
            <span role="status" class="mr-auto min-w-0 font-mono text-xs" :class="themeResult?.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ themeResult?.text }}</span>
            <AppButton type="submit" size="sm" :loading="applying" :disabled="draft === themeKey">Apply</AppButton>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>
