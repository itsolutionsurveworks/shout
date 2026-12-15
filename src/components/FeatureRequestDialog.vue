<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { supabase } from "../lib/supabase";
import AppButton from "./ui/AppButton.vue";
import AppDialog from "./ui/AppDialog.vue";

// "Suggest a feature": what is typed goes to the developers. Nothing is read back.
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const MAX = 1000; // the same limit as supabase/feature_requests.sql
const message = ref(""); // kept when the dialog is closed, so a stray click loses nothing
const sending = ref(false);
const sent = ref(false);
const problem = ref("");
const thanks = ref<HTMLElement | null>(null);
watch(() => props.open, (open) => { if (open) { sent.value = false; problem.value = ""; } });

async function send() {
  const text = message.value.trim();
  if (!text || sending.value) return;
  sending.value = true;
  problem.value = "";
  const { error } = await supabase.from("feature_requests").insert({ message: text, app_version: __APP_VERSION__ });
  sending.value = false;
  if (error) {
    console.error("Feature request failed", error);
    // PGRST205 / 42P01: the table is not there yet.
    problem.value = error.code === "PGRST205" || error.code === "42P01" ? "Feature requests aren't set up yet."
      : "Couldn't send. Check the connection and try again.";
    return;
  }
  message.value = "";
  sent.value = true;
  await nextTick();
  thanks.value?.focus(); // the box that had the cursor is gone
}
</script>

<template>
  <AppDialog :open="open" title="Suggest a feature" @close="emit('close')">
    <div v-if="sent" ref="thanks" tabindex="-1" role="status" class="focus:outline-none">
      <p class="text-sm">Thanks, your request was sent.</p>
    </div>
    <form v-else id="feature-request" @submit.prevent="send">
      <label for="feature-text" class="mb-1.5 block text-sm text-ink-muted">What would make Shout better for you?</label>
      <textarea id="feature-text" v-model="message" data-autofocus rows="5" :maxlength="MAX" placeholder="Describe it in your own words"
        class="block w-full resize-none rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
        @keydown.ctrl.enter.prevent="send" />
      <p class="mt-1 flex justify-between gap-2 text-2xs text-ink-muted">
        <span>Ctrl+Enter sends</span><span class="tabular-nums">{{ message.length }}/{{ MAX }}</span>
      </p>
      <p v-if="problem" class="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{{ problem }}</p>
    </form>
    <template #footer>
      <AppButton v-if="sent" @click="emit('close')">Done</AppButton>
      <template v-else>
        <AppButton variant="ghost" @click="emit('close')">Cancel</AppButton>
        <AppButton :loading="sending" :disabled="!message.trim()" @click="send">Send</AppButton>
      </template>
    </template>
  </AppDialog>
</template>
