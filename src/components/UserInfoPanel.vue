<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { X } from "lucide-vue-next";
import { roleLabel, supabase, type Profile } from "../lib/supabase";
import { SUPPORT } from "../lib/outside";
import { resource } from "../lib/resource";
import { MINUTES } from "../lib/cache";
import AppButton from "./ui/AppButton.vue";
import { useEscape } from "../lib/dismiss";
import UserAvatar from "./UserAvatar.vue";

// Right-side panel with one person's profile. Opened by clicking their name in the chat header;
// the group equivalent is GroupMembersPanel. Wrap it in <Transition name="side-panel">.
// canMute: a developer looking at someone from another organization, who can be stopped from writing to support.
const props = defineProps<{ user: Profile; online: boolean; canMute?: boolean }>();
const emit = defineEmits<{ close: [] }>();
useEscape(() => true, () => emit("close"));

// Whether they are muted, as last read: shown at once when the panel is opened again.
function muteOf(id: string) {
  return resource<boolean>(`mute:${id}`, async () => {
    const { data, error } = await supabase.from("dev_mutes").select("user_id").eq("user_id", id);
    if (error) throw new Error(error.message);
    return !!data?.length;
  }, { ttl: 10 * MINUTES });
}
const current = computed(() => (props.canMute ? muteOf(props.user.id) : null));
const muted = computed(() => current.value?.data.value ?? null); // unknown until read
const muteError = ref("");
watch(current, (mute) => {
  muteError.value = "";
  void mute?.ensure();
}, { immediate: true });
async function toggleMute() {
  const entry = current.value;
  if (!entry) return;
  const id = props.user.id, mute = !muted.value;
  const { error } = mute ? await supabase.from("dev_mutes").insert({ user_id: id })
    : await supabase.from("dev_mutes").delete().eq("user_id", id);
  muteError.value = error ? "Couldn't save that. Try again." : "";
  if (!error) entry.set(mute);
}

const details = computed(() => [
  ["Organization", props.user.org_name === SUPPORT ? "" : props.user.org_name],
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
          <p class="text-xs" :class="online ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'">{{ online ? "Online" : user.org_name ?? "Offline" }}</p>
        </section>
        <dl class="px-4 py-2">
          <div v-for="[name, value] in details" :key="name" class="py-2">
            <dt class="text-xs text-ink-muted">{{ name }}</dt>
            <dd class="break-words text-sm" :class="name === 'Role' ? 'capitalize' : ''">{{ value }}</dd>
          </div>
        </dl>
        <div v-if="canMute && muted !== null" class="border-t border-slate-100 px-4 py-3">
          <AppButton variant="secondary" size="sm" @click="toggleMute">{{ muted ? "Unmute" : "Mute from support" }}</AppButton>
          <p class="mt-1 text-xs text-ink-muted">{{ muted ? "Their messages to you are refused." : "Stops their messages reaching you." }}</p>
          <p v-if="muteError" role="alert" class="mt-1 text-xs text-red-600 dark:text-red-400">{{ muteError }}</p>
        </div>
      </div>
    </aside>
  </div>
</template>
