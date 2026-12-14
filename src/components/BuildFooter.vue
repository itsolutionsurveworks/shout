<script setup lang="ts">
import { onMounted, ref } from "vue";
import { CHANGELOG, SIGNATURE, hasUnseenRelease, markReleaseSeen } from "../lib/changelog";
import AppDialog from "./ui/AppDialog.vue";
import AppButton from "./ui/AppButton.vue";

// Version and build time are injected by Vite at build time (see vite.config.ts).
const version = __APP_VERSION__;
// autoOpen: show "What's new" once after an update. Only signed-in windows pass it, so the
// small sign-in window never opens the dialog. plain: version and date only, no changelog link.
const props = withDefaults(defineProps<{ autoOpen?: boolean; plain?: boolean }>(), { autoOpen: false, plain: false });
const built = new Date(__BUILD_TIME__).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

const open = ref(false);
const sections = [
  { key: "added", label: "Added" },
  { key: "changed", label: "Changed" },
  { key: "fixed", label: "Fixed" },
] as const;

function close() {
  open.value = false;
  markReleaseSeen(version);
}

// Opens by itself once after each update; the version link reopens it any time.
onMounted(() => {
  if (props.autoOpen && !props.plain && hasUnseenRelease(version)) open.value = true;
});
</script>

<template>
  <!-- Single root element: the parent's class (e.g. absolute positioning) only applies when there is one root -->
  <div>
    <p class="text-center text-2xs text-slate-400">
      <span v-if="plain">v{{ version }} · Last updated {{ built }}</span>
      <template v-else>
        <button type="button" class="hover:text-slate-600 hover:underline" title="What's new" @click="open = true">v{{ version }}</button>
        · Last updated {{ built }}
      </template>
    </p>

  <AppDialog v-if="!plain" :open="open" title="What's new" @close="close">
    <div class="space-y-5 pr-1">
      <section v-for="r in CHANGELOG" :key="r.version">
        <h3 class="text-sm font-semibold">v{{ r.version }} <span class="font-normal text-slate-400">· {{ r.date }}</span></h3>
        <template v-for="s in sections" :key="s.key">
          <div v-if="r[s.key]?.length" class="mt-2">
            <p class="text-xs font-medium uppercase tracking-wide text-slate-400">{{ s.label }}</p>
            <ul class="ml-4 list-disc text-sm text-slate-600">
              <li v-for="item in r[s.key]" :key="item">{{ item }}</li>
            </ul>
          </div>
        </template>
      </section>
      <p class="text-sm italic text-slate-500">{{ SIGNATURE }}</p>
    </div>
    <template #footer>
      <AppButton data-autofocus @click="close">Got it</AppButton>
    </template>
  </AppDialog>
  </div>
</template>
