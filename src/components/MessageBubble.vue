<script setup lang="ts">
import { computed } from "vue";
import { Info } from "lucide-vue-next";
import type { ChatMessage } from "../lib/thread";
import { gifUrl } from "../lib/media";
import ReceiptIcon from "./ReceiptIcon.vue";
import MessageContent from "./MessageContent.vue";

// first / last: where it sits in a run of messages from one person. The first gets the tail, the name and
// the wider gap. On the speaker's side the corners between two bubbles of a run are pulled in, so the run
// reads as one stack under its tail.
// The audit log adds: plain (no info button, ticks on both sides), a note after the time (a button when
// noteAction) and a mark around search matches.
const props = defineProps<{ msg: ChatMessage; senderName?: string; first?: boolean; last?: boolean; plain?: boolean; note?: string; noteAction?: boolean; mark?: boolean }>();
defineEmits<{ info: []; note: [] }>();
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const isImage = computed(() => !!gifUrl(props.msg.message));
</script>

<template>
  <div class="group flex flex-col" :class="[msg.mine ? 'items-end' : 'items-start', first ? 'mt-2' : 'mt-0.5']">
    <div class="relative max-w-[min(85%,32rem)] rounded-2xl px-2.5 pb-1.5 shadow-sm"
      :class="[isImage && !(senderName && first) ? 'pt-2.5' : 'pt-1.5', msg.mine ? 'bubble-mine' : 'bg-bubble',
        msg.mine ? [first ? 'rounded-tr-none' : 'rounded-tr-md', last ? '' : 'rounded-br-md'] : [first ? 'rounded-tl-none' : 'rounded-tl-md', last ? '' : 'rounded-bl-md'],
        mark ? 'ring-2 ring-emerald-500' : '']">
      <!-- The tail points to whoever is speaking, as in the shout pop-up. -->
      <span v-if="first" data-tail aria-hidden="true" class="absolute top-0 h-3 w-[calc(0.5rem+1px)]"
        :class="msg.mine ? '-right-2 bubble-mine [clip-path:polygon(0_0,100%_0,0_100%)]' : '-left-2 bg-bubble [clip-path:polygon(0_0,100%_0,100%_100%)]'" />
      <p v-if="senderName && first" class="mb-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">{{ senderName }}</p>
      <button v-if="msg.mine && !plain" type="button"
        class="absolute -left-6 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-500 opacity-0 transition-opacity hover:bg-slate-200 hover:text-slate-800 focus-visible:opacity-100 group-hover:opacity-100"
        title="Message info" aria-label="Message info" @click="$emit('info')"><Info class="h-4 w-4" /></button>
      <!-- The time shares the last line when there is room, and drops below when there isn't. -->
      <div :class="isImage ? 'flex flex-col' : 'flex flex-wrap items-end justify-end gap-x-2'">
        <MessageContent :text="msg.message" text-class="mr-auto min-w-0 text-sm text-slate-900">
          <span class="ml-auto flex shrink-0 items-center gap-1 text-2xs text-ink-muted">
            {{ time(msg.created_at) }}
            <template v-if="note">
              · <button v-if="noteAction" type="button" class="underline hover:text-ink" title="Show each member" @click="$emit('note')">{{ note }}</button>
              <template v-else>{{ note }}</template>
            </template>
            <ReceiptIcon v-if="msg.mine || plain" :receipt="msg.receipt" />
          </span>
        </MessageContent>
      </div>
    </div>
  </div>
</template>
