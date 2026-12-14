<script setup lang="ts">
import { onMounted } from "vue";
import { CHANGELOG, SIGNATURE, hasUnseenRelease, markReleaseSeen } from "../lib/changelog";
import AppDialog from "./ui/AppDialog.vue";
import AppButton from "./ui/AppButton.vue";

// Opens by itself once after each update, and from the account menu any time. Only signed-in windows
// include it, so the small sign-in window never shows it.
defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [boolean] }>();
const version = __APP_VERSION__;

const sections = [
  { key: "added", label: "Added" },
  { key: "changed", label: "Changed" },
  { key: "fixed", label: "Fixed" },
] as const;

function close() {
  emit("update:open", false);
  markReleaseSeen(version);
}

onMounted(() => {
  if (hasUnseenRelease(version)) emit("update:open", true);
});
</script>

<template>
  <AppDialog :open="open" title="What's new" @close="close">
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
</template>
