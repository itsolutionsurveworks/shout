<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { CircleCheck } from "lucide-vue-next";
import { supabase, type Profile } from "../lib/supabase";
import { SUPPORT, type Card } from "../lib/outside";
import { clampShout, maxFor } from "../lib/limits";
import AppButton from "./ui/AppButton.vue";
import AppDialog from "./ui/AppDialog.vue";
import UserAvatar from "./UserAvatar.vue";

// "Shout support": a shout to the developer, from anyone, receivers included. It waits for them if they are
// away, and their reply arrives as a popup like any other shout.
const props = defineProps<{ open: boolean; me: Profile; contact: Card }>();
const emit = defineEmits<{ close: [] }>();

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
  const { error } = await supabase.from("notifications")
    .insert({ sender_id: props.me.id, recipient_id: props.contact.id, message: text, batch_id: crypto.randomUUID(), group_id: null });
  sending.value = false;
  if (error) {
    console.error("Shout to support failed", error);
    problem.value = error.message.includes("Spam Detected") ? "Please wait a minute before writing to support again."
      : error.code === "P0001" ? `${error.message}.` // a refusal, in words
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
  <AppDialog :open="open" :title="SUPPORT" @close="emit('close')">
    <div v-if="sent" ref="thanks" tabindex="-1" role="status" class="flex flex-col items-center gap-2 py-3 text-center focus:outline-none">
      <CircleCheck class="h-10 w-10 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
      <p class="text-sm">Sent to {{ contact.full_name }}. The reply will pop up like any shout.</p>
    </div>
    <form v-else @submit.prevent="send">
      <div class="mb-3 flex items-center gap-2.5">
        <UserAvatar :user="contact" size-class="h-9 w-9" />
        <p class="min-w-0 text-sm"><span class="block truncate font-medium">{{ contact.full_name }}</span>
          <span class="block text-xs text-ink-muted">Only the two of you see this.</span></p>
      </div>
      <textarea v-model="message" data-autofocus rows="4" placeholder="What do you need help with?" aria-label="Message to support"
        class="field block resize-none"
        @input="message = clampShout(message)" @keydown.ctrl.enter.prevent="send" />
      <p class="mt-1 flex justify-between gap-2 text-2xs text-ink-muted">
        <span>Ctrl+Enter sends</span><span class="tabular-nums">{{ message.length }}/{{ maxFor(message) }}</span>
      </p>
      <p v-if="problem" class="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{{ problem }}</p>
    </form>
    <template #footer>
      <AppButton v-if="sent" @click="emit('close')">Done</AppButton>
      <template v-else>
        <AppButton variant="ghost" @click="emit('close')">Cancel</AppButton>
        <AppButton :loading="sending" :disabled="!message.trim()" @click="send">Shout</AppButton>
      </template>
    </template>
  </AppDialog>
</template>
