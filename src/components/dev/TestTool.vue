<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { supabase, type Profile } from "../../lib/supabase";
import { clampShout, maxFor, SHOUT_MAX } from "../../lib/limits";
import AppButton from "../ui/AppButton.vue";
import { clock } from "./format";

// Sends a real shout from you, so the incoming popup opens exactly as it would for anyone.
const props = defineProps<{ users: Profile[]; meId: string }>();

const PRESETS = [
  { label: "Short", text: "Test shout from Dev panel" },
  { label: `${SHOUT_MAX} characters`, text: "This test shout is as long as a message can be. ".repeat(3).slice(0, SHOUT_MAX) },
  { label: "Long link", text: `https://example.com/${"a-very-long-path/".repeat(12)}end` },
];

const recipient = ref(props.meId);
const message = ref(PRESETS[0].text);
const sending = ref(false);
const result = ref<{ text: string; failed: boolean } | null>(null);
const limit = computed(() => maxFor(message.value));
const people = computed(() => [...props.users].sort((a, b) => a.full_name.localeCompare(b.full_name)));
watch(message, (text) => { message.value = clampShout(text); });

async function send() {
  const text = message.value.trim();
  const to = props.users.find((u) => u.id === recipient.value);
  if (!text || !to) return (result.value = { text: "Pick a recipient and enter a message.", failed: true });
  sending.value = true;
  result.value = null;
  const started = performance.now();
  const { error } = await supabase.from("notifications").insert({
    sender_id: props.meId,
    recipient_id: to.id,
    message: text,
    batch_id: crypto.randomUUID(),
    group_id: null,
  });
  const took = Math.round(performance.now() - started);
  sending.value = false;
  result.value = error
    ? { text: `${clock(new Date())}  failed after ${took} ms: ${error.message}`, failed: true }
    : { text: `${clock(new Date())}  sent to ${to.full_name} in ${took} ms`, failed: false };
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto">
    <form class="m-3 max-w-md rounded-lg border border-line-soft bg-surface" @submit.prevent="send">
      <h2 class="border-b border-line-soft px-3 py-2 font-semibold">Shout test</h2>
      <div class="space-y-3 p-3">
        <div>
          <label for="test-recipient" class="mb-1 block text-ink-muted">Recipient</label>
          <select id="test-recipient" v-model="recipient" class="dev-field">
            <option v-for="u in people" :key="u.id" :value="u.id">{{ u.full_name }}{{ u.id === meId ? " (me)" : "" }}</option>
          </select>
        </div>
        <div>
          <label for="test-text" class="mb-1 flex justify-between text-ink-muted">
            Message <span class="font-mono text-2xs tabular-nums">{{ message.length }}/{{ limit }}</span>
          </label>
          <input id="test-text" v-model="message" placeholder="Type a message…" class="dev-field" />
        </div>
        <div class="flex items-center gap-1.5">
          <span class="text-ink-muted">Fill with</span>
          <button v-for="p in PRESETS" :key="p.label" type="button"
            class="rounded-full border border-line px-2.5 py-0.5 text-ink-muted hover:text-ink" @click="message = p.text">{{ p.label }}</button>
        </div>
        <div class="flex items-center justify-end gap-3">
          <span role="status" class="mr-auto min-w-0 whitespace-pre-wrap font-mono text-2xs" :class="result?.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">{{ result?.text }}</span>
          <AppButton type="submit" size="sm" :loading="sending">Send test shout</AppButton>
        </div>
      </div>
    </form>
  </div>
</template>
