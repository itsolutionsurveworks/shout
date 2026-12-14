<script setup lang="ts">
import InitialsArt from "./ui/InitialsArt.vue";
// Round group avatar: the group's photo, or its initials on its own color when it has none.
defineProps<{ group: { id?: string; name: string; avatar_url?: string | null }; sizeClass?: string }>();
</script>

<template>
  <img v-if="group.avatar_url" :src="group.avatar_url" :alt="group.name"
    class="shrink-0 rounded-full bg-slate-100 object-cover" :class="sizeClass ?? 'h-9 w-9'" />
  <span v-else class="shrink-0" :class="sizeClass ?? 'h-9 w-9'" role="img" :aria-label="group.name">
    <InitialsArt :name="group.name" :color-key="group.id ?? group.name" />
  </span>
</template>
