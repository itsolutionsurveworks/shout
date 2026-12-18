<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { ChevronRight } from "lucide-vue-next";
import { CHANGELOG, SIGNATURE, hasUnseenRelease, markReleaseSeen } from "../lib/changelog";
import AppDialog from "./ui/AppDialog.vue";
import AppButton from "./ui/AppButton.vue";
import ShoutMark from "./ui/ShoutMark.vue";
import ReleaseNotes from "./ReleaseNotes.vue";

// Opens by itself once after each update, and from the account menu any time. Only signed-in windows
// include it, so the small sign-in window never shows it. The newest release is shown in full; older
// ones are folded away.
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [boolean] }>();
const version = __APP_VERSION__;

const latest = computed(() => CHANGELOG.find((r) => r.version === version) ?? CHANGELOG[0]);
const earlier = computed(() => CHANGELOG.filter((r) => r !== latest.value));
const showEarlier = ref(false);
const earlierBox = ref<HTMLElement | null>(null);
// What was just opened is below the fold: bring it into view.
const reveal = () => void nextTick(() => earlierBox.value?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
const unfolded = ref<string | null>(null);
// Each time it opens, only the newest is showing.
watch(() => props.open, () => { showEarlier.value = false; unfolded.value = null; });

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });

function close() {
  emit("update:open", false);
  markReleaseSeen(version);
}

onMounted(() => {
  if (hasUnseenRelease(version)) emit("update:open", true);
});
</script>

<template>
  <AppDialog :open="open" title="What's new" size="lg" @close="close">
    <template #hero>
      <!-- The sign-in panel's own look: deep green with the drawings, and the megaphone shouts once. -->
      <div class="panel-texture flex items-center gap-4 border-b-2 border-brand-stripe bg-brand-panel px-6 py-4 pr-12 text-white" data-whats-new-band>
        <div class="relative h-14 w-14 shrink-0">
          <ShoutMark class="shout-mark h-full w-full drop-shadow-lg" />
          <svg class="shout-waves pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="57 60 404 404" aria-hidden="true">
            <g transform="translate(328 219) rotate(-13)">
              <path v-for="i in 3" :key="i" d="M169-98A195 195 0 0 1 169 98A330 330 0 0 0 169-98Z" />
            </g>
          </svg>
        </div>
        <div class="min-w-0">
          <h2 class="text-lg font-semibold leading-tight">What's new in Shout</h2>
          <p class="mt-1.5 inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-medium">v{{ latest.version }} · {{ day(latest.date) }}</p>
        </div>
      </div>
    </template>

    <div class="pr-1">
      <ReleaseNotes :release="latest" />

      <div v-if="earlier.length" ref="earlierBox" class="mt-5 border-t border-line-soft pt-3">
        <button type="button" class="flex w-full items-center gap-1.5 rounded-md py-1 text-sm font-medium text-slate-600 hover:text-ink"
          :aria-expanded="showEarlier" @click="showEarlier = !showEarlier; reveal()">
          <ChevronRight class="h-4 w-4 transition-transform" :class="{ 'rotate-90': showEarlier }" aria-hidden="true" /> Earlier versions
        </button>
        <ul v-if="showEarlier" class="mt-1 space-y-1">
          <li v-for="r in earlier" :key="r.version">
            <button type="button" class="flex w-full items-baseline gap-2 rounded-md py-1.5 pl-5 text-left text-sm hover:bg-slate-100"
              :aria-expanded="unfolded === r.version" @click="unfolded = unfolded === r.version ? null : r.version; reveal()">
              <span class="font-semibold text-ink">v{{ r.version }}</span>
              <span class="text-ink-faint">{{ day(r.date) }}</span>
            </button>
            <div v-if="unfolded === r.version" class="py-2 pl-5"><ReleaseNotes :release="r" /></div>
          </li>
        </ul>
      </div>
    </div>

    <template #footer>
      <p class="mr-auto self-center text-xs italic text-ink-muted">{{ SIGNATURE }}</p>
      <AppButton data-autofocus @click="close">Got it</AppButton>
    </template>
  </AppDialog>
</template>
