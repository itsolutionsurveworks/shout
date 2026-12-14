<script setup lang="ts">
import { ref, watch } from "vue";
import InitialsArt from "./ui/InitialsArt.vue";
// Round avatar: the user's uploaded photo. Without one, or when it can't be loaded, their initials
// on their own color. Parents can overlay a status dot through the default slot.
const props = defineProps<{ user: { id?: string; full_name?: string | null; avatar_url?: string | null }; sizeClass?: string }>();
const broken = ref(false);
watch(() => props.user.avatar_url, () => (broken.value = false));
</script>

<template>
  <span class="relative flex shrink-0 items-center justify-center" :class="sizeClass ?? 'h-9 w-9'">
    <img v-if="user.avatar_url && !broken" :src="user.avatar_url" :alt="user.full_name ?? ''" @error="broken = true"
      class="h-full w-full rounded-full bg-slate-100 object-cover" />
    <span v-else-if="user.full_name?.trim()" class="h-full w-full" role="img" :aria-label="user.full_name">
      <InitialsArt :name="user.full_name" :color-key="user.id ?? user.full_name" />
    </span>
    <span v-else class="flex h-full w-full items-center justify-center rounded-full bg-slate-100 p-[22%] text-ink-faint"
      role="img" aria-label="No photo">
      <svg viewBox="0 0 24 24" class="h-full w-full" fill="currentColor" aria-hidden="true">
        <path d="M12 12.25a4.6 4.6 0 1 0 0-9.2 4.6 4.6 0 0 0 0 9.2Zm0 2.25c-3.5 0-7.75 1.75-7.75 4.75V21h15.5v-1.75c0-3-4.25-4.75-7.75-4.75Z" />
      </svg>
    </span>
    <slot />
  </span>
</template>
