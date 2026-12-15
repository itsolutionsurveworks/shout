<script setup lang="ts">
// What the top bar has to say: the shared message, an update in progress, or a problem. In the bar it
// is a pill that opens to the whole text; in the narrow receiver window it is a strip that wraps.
import { computed, ref, watch } from "vue";
import { LoaderCircle, TriangleAlert } from "lucide-vue-next";
import MegaphoneIcon from "./ui/MegaphoneIcon.vue";
import { useEscape } from "../lib/dismiss";

// A notice with an action runs it when clicked, instead of opening its text.
const props = defineProps<{ notice: { text: string; tone: "message" | "busy" | "error"; action?: () => void } | null; strip?: boolean }>();
function press() {
  if (props.notice?.action) return props.notice.action();
  open.value = !props.strip && !open.value;
}

const icon = computed(() => ({ message: MegaphoneIcon, busy: LoaderCircle, error: TriangleAlert })[props.notice?.tone ?? "message"]);
const open = ref(false);
useEscape(() => open.value, () => { open.value = false; });
// A different kind of notice closes the box; download progress ticking over does not.
watch(() => props.notice?.tone, () => { open.value = false; });
watch(() => !props.notice, (gone) => { if (gone) open.value = false; });
</script>

<template>
  <div :class="strip ? 'relative z-10 shrink-0' : 'relative flex min-w-0 flex-1 justify-center'">
    <div role="status" :class="{ 'flex min-w-0 max-w-full': !strip }">
      <Transition name="notice" mode="out-in">
        <component :is="strip && !notice.action ? 'p' : 'button'" v-if="notice" :key="notice.tone" class="notice"
          :class="strip ? 'notice-strip' : 'notice-pill'" :data-tone="notice.tone"
          v-bind="strip && !notice.action ? {} : { type: 'button', title: notice.text, 'aria-expanded': notice.action ? undefined : open }" @click="press">
          <span class="notice-icon" aria-hidden="true">
            <component :is="icon" :class="[notice.tone === 'message' ? 'h-4 w-4' : 'h-3.5 w-3.5', { 'animate-spin': notice.tone === 'busy' }]" />
          </span>
          <span class="min-w-0" :class="strip ? 'break-words' : 'truncate'">{{ notice.text }}</span>
        </component>
      </Transition>
    </div>
    <template v-if="open && notice">
      <div class="fixed inset-0 z-10" @click="open = false" />
      <p class="notice-full view-in absolute left-1/2 top-full z-20 mt-2 w-max max-w-[20rem] -translate-x-1/2 whitespace-pre-wrap break-words rounded-lg border border-line bg-surface p-3 text-left text-sm text-ink shadow-lg">{{ notice.text }}</p>
    </template>
  </div>
</template>
