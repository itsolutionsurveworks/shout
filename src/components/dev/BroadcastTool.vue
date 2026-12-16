<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { supabase, type HeaderMessage, type Organization } from "../../lib/supabase";
import { allOrgs, patchOrg } from "../../lib/outside";
import { THEMES, THEME_KEYS, isThemeKey, themeColors, type ThemeKey } from "../../lib/themes";
import { isDark } from "../../lib/appearance";
import AppButton from "../ui/AppButton.vue";
import { explain } from "./orgs";

// The two things people see: the message in the top bar and the app theme. For everyone, or, with an
// organization picked, for it alone (supabase/org_targets.sql). `org` is that organization; the parent gives
// this a new copy when the pick changes.
const props = defineProps<{ org: Organization | null; headerMessage: HeaderMessage | null; themeKey: ThemeKey }>();
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

type Result = { text: string; failed: boolean } | null;
const audience = computed(() => (props.org ? `only ${props.org.name} sees this` : "everyone sees this"));

// ---- Header message -----------------------------------------------------
const MESSAGE_MAX = 200;
// What is stored for whoever is being edited. An organization without its own follows everyone's.
const stored = computed(() => {
  const own = props.org?.header_message;
  return props.org
    ? { own: own != null, message: own ?? "", enabled: own !== "" }
    : { own: true, message: props.headerMessage?.message ?? "", enabled: props.headerMessage?.enabled ?? false };
});
const own = ref(stored.value.own);
const message = ref(stored.value.message);
const enabled = ref(stored.value.enabled);
const dirty = ref(false);
const saving = ref(false);
const headerResult = ref<Result>(null);
const preview = computed(() => message.value.trim());
// What they will see once saved.
const shown = computed(() => (own.value
  ? (enabled.value ? preview.value : "")
  : (props.headerMessage?.enabled ? props.headerMessage.message : "")));

// The form follows the stored value (refresh, realtime) unless something here is not saved yet.
watch(stored, (s) => {
  if (dirty.value) return;
  own.value = s.own;
  message.value = s.message;
  enabled.value = s.enabled;
});
function edited() {
  dirty.value = true;
  headerResult.value = null;
}

async function saveHeader() {
  const org = props.org;
  const value: HeaderMessage = { message: preview.value, enabled: enabled.value };
  const header_message = own.value ? (enabled.value ? preview.value : "") : null;
  saving.value = true;
  headerResult.value = null;
  const { error } = org
    ? await supabase.from("organizations").update({ header_message }).eq("id", org.id)
    : await supabase.from("header_message").update(value).eq("id", 1);
  saving.value = false;
  if (error) return (headerResult.value = { text: explain(error), failed: true });
  dirty.value = false;
  if (org) patchOrg(org.id, { header_message });
  else emit("headerSaved", value);
  headerResult.value = { text: "Saved", failed: false };
}

// ---- App theme ----------------------------------------------------------
// Everyone's is in the app_theme table, an organization's own on the organization ("" here: none of its own).
// App.vue applies it live.
const current = computed<ThemeKey | "">(() => (props.org ? (isThemeKey(props.org.theme_key) ? props.org.theme_key : "") : props.themeKey));
const draft = ref<ThemeKey | "">(current.value);
const applying = ref(false);
const themeResult = ref<Result>(null);
watch(current, (now, before) => { if (draft.value === before) draft.value = now; });

async function applyDraft() {
  const org = props.org, key = draft.value;
  applying.value = true;
  themeResult.value = null;
  const { error } = org
    ? await supabase.from("organizations").update({ theme_key: key || null }).eq("id", org.id)
    : await supabase.from("app_theme").update({ theme_key: key, updated_at: new Date().toISOString() }).eq("id", 1);
  applying.value = false;
  if (error) return (themeResult.value = { text: explain(error), failed: true });
  if (org) patchOrg(org.id, { theme_key: key || null });
  else if (key) emit("themeSaved", key);
  themeResult.value = { text: "Applied", failed: false };
}

// ---- Who does not follow everyone's -------------------------------------
const overrides = computed(() => allOrgs.value
  .filter((o) => o.header_message != null || o.theme_key)
  .map((o) => ({
    id: o.id,
    name: o.name,
    what: [
      o.header_message == null ? "" : o.header_message ? `message “${o.header_message}”` : "no message",
      isThemeKey(o.theme_key) ? `${THEMES[o.theme_key].label} theme` : "",
    ].filter(Boolean).join(" · "),
  })));
const resetting = ref("");
const resetProblem = ref("");
async function reset(id: string) {
  resetting.value = id;
  resetProblem.value = "";
  const { error } = await supabase.from("organizations").update({ header_message: null, theme_key: null }).eq("id", id);
  resetting.value = "";
  if (error) return (resetProblem.value = explain(error));
  patchOrg(id, { header_message: null, theme_key: null });
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto">
    <div class="flex min-h-full flex-col">
      <!-- Above the forms: who does not get what they set for everyone. -->
      <section v-if="!org && overrides.length" data-overrides class="border-b border-line">
        <h2 class="border-b border-line-soft px-3 py-2 font-semibold">Organizations with their own</h2>
        <p v-if="resetProblem" role="alert" class="px-3 py-1.5 font-mono text-red-600 dark:text-red-400">{{ resetProblem }}</p>
        <ul>
          <li v-for="o in overrides" :key="o.id" class="flex items-center gap-3 border-b border-line-soft px-3 py-1.5 last:border-0">
            <span class="shrink-0 font-semibold">{{ o.name }}</span>
            <span class="min-w-0 flex-1 truncate text-ink-muted" :title="o.what">{{ o.what }}</span>
            <AppButton variant="secondary" size="sm" class="shrink-0" :loading="resetting === o.id" @click="reset(o.id)">Reset</AppButton>
          </li>
        </ul>
      </section>
      <div class="grid flex-1 grid-cols-2">
        <form class="min-w-0 border-r border-line-soft" @submit.prevent="saveHeader">
          <h2 class="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2 font-semibold">
            Header message <span class="min-w-0 truncate font-mono text-xs font-normal text-amber-700 dark:text-amber-300">{{ audience }}</span>
          </h2>
          <div class="space-y-3 p-3">
            <fieldset v-if="org" class="flex gap-4">
              <legend class="sr-only">Which message</legend>
              <label class="flex cursor-pointer items-center gap-1.5"><input v-model="own" type="radio" name="own-message" :value="false" class="accent-emerald-600" @change="edited" /> Same as everyone</label>
              <label class="flex cursor-pointer items-center gap-1.5"><input v-model="own" type="radio" name="own-message" :value="true" class="accent-emerald-600" @change="edited" /> Their own</label>
            </fieldset>
            <div class="flex h-control items-center justify-end rounded-md [background:var(--theme-header)] px-3" aria-label="Preview">
              <span class="hdr-fg-text min-w-0 flex-1 truncate text-right" :class="shown ? 'text-slate-700' : 'italic text-slate-700 opacity-70'">
                {{ shown || (own && enabled ? "Empty message" : "Hidden") }}
              </span>
            </div>
            <template v-if="own">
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
            </template>
            <div class="flex items-center justify-end gap-3">
              <span role="status" class="mr-auto min-w-0 font-mono text-xs" :class="headerResult?.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ headerResult?.text }}</span>
              <AppButton type="submit" size="sm" :loading="saving">Save</AppButton>
            </div>
          </div>
        </form>

        <form class="min-w-0" @submit.prevent="applyDraft">
          <h2 class="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2 font-semibold">
            Theme <span class="min-w-0 truncate font-mono text-xs font-normal text-amber-700 dark:text-amber-300">{{ audience }}</span>
          </h2>
          <div class="space-y-3 p-3">
            <fieldset class="grid grid-cols-2 gap-2">
              <legend class="sr-only">App theme</legend>
              <label v-if="org" class="col-span-2 flex cursor-pointer items-center gap-1.5">
                <input v-model="draft" type="radio" name="theme" value="" class="accent-emerald-600" />
                Same as everyone <span class="text-ink-muted">({{ THEMES[themeKey].label }})</span>
              </label>
              <label v-for="k in THEME_KEYS" :key="k" class="min-w-0 cursor-pointer" :title="THEMES[k].preview">
                <input v-model="draft" type="radio" name="theme" :value="k" class="peer sr-only" />
                <span class="block overflow-hidden rounded-md border border-line peer-checked:border-emerald-600 peer-checked:ring-2 peer-checked:ring-emerald-600 peer-focus-visible:outline-2 peer-focus-visible:outline-white">
                  <span class="flex h-6 items-center gap-1.5 px-2" :style="{ background: themeColors(k, isDark).header }">
                    <span v-if="THEMES[k].badge" aria-hidden="true">{{ THEMES[k].badge }}</span>
                    <span class="truncate font-semibold text-slate-800">{{ THEMES[k].label }}</span>
                  </span>
                  <span class="flex h-6 items-center justify-between px-2" :style="{ background: themeColors(k, isDark).background }">
                    <span data-swatch class="h-1.5 w-8 rounded-full" :style="{ background: THEMES[k].accent }" />
                    <span v-if="k === current" class="font-mono text-2xs text-slate-600">live</span>
                  </span>
                </span>
              </label>
            </fieldset>
            <p v-if="draft" class="text-ink-muted">{{ THEMES[draft].preview }}</p>
            <div class="flex items-center justify-end gap-3">
              <span role="status" class="mr-auto min-w-0 font-mono text-xs" :class="themeResult?.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ themeResult?.text }}</span>
              <AppButton type="submit" size="sm" :loading="applying" :disabled="draft === current">Apply</AppButton>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
