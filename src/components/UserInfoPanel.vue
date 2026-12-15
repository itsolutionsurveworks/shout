<script setup lang="ts">
import { computed } from "vue";
import { X } from "lucide-vue-next";
import { roleLabel, type Profile } from "../lib/supabase";
import { useEscape } from "../lib/dismiss";
import UserAvatar from "./UserAvatar.vue";

// Right-side panel with one person's profile. Opened by clicking their name in the chat header;
// the group equivalent is GroupMembersPanel. Wrap it in <Transition name="side-panel">.
const props = defineProps<{ user: Profile; online: boolean }>();
const emit = defineEmits<{ close: [] }>();
useEscape(() => true, () => emit("close"));

const details = computed(() => [
  ["Department", props.user.department],
  ["Role", roleLabel(props.user.role)],
  ["Username", props.user.username ?? props.user.email],
].filter(([, value]) => value));
</script>

<template>
  <!-- Full-size overlay: clicking anywhere outside the panel closes it. -->
  <div class="absolute inset-0 z-20 flex justify-end bg-transparent" @click.self="$emit('close')">
    <aside class="flex w-80 flex-col border-l border-slate-200 bg-surface shadow-xl" aria-label="Contact info">
      <header class="box-content flex h-bar shrink-0 items-center gap-2 border-b border-line bg-slate-100 px-3">
        <h3 class="flex-1 text-base font-medium">Contact info</h3>
        <button type="button" class="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900" title="Close" aria-label="Close" @click="$emit('close')"><X class="h-4 w-4" /></button>
      </header>
      <div class="min-h-0 flex-1 overflow-auto">
        <section class="flex flex-col items-center gap-1 border-b border-slate-100 px-4 py-5 text-center">
          <UserAvatar :user="user" size-class="h-24 w-24 text-2xl" />
          <p class="mt-2 max-w-full break-words text-base font-semibold">{{ user.full_name }}</p>
          <p class="text-xs" :class="online ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'">{{ online ? "Online" : "Offline" }}</p>
        </section>
        <dl class="px-4 py-2">
          <div v-for="[name, value] in details" :key="name" class="py-2">
            <dt class="text-xs text-ink-muted">{{ name }}</dt>
            <dd class="break-words text-sm" :class="name === 'Role' ? 'capitalize' : ''">{{ value }}</dd>
          </div>
        </dl>
      </div>
    </aside>
  </div>
</template>
