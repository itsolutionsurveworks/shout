<script setup lang="ts">
import { ref, watch } from "vue";
import InitialsArt from "./ui/InitialsArt.vue";
// Round group avatar: the group's photo. Without one, or when it can't be loaded, its initials.
const props = defineProps<{ group: { id?: string; name: string; avatar_url?: string | null }; sizeClass?: string }>();
const broken = ref(false);
watch(() => props.group.avatar_url, () => (broken.value = false));
</script>

<template>
  <img v-if="group.avatar_url && !broken" :src="group.avatar_url" :alt="group.name" @error="broken = true"
    class="shrink-0 rounded-full bg-slate-100 object-cover" :class="sizeClass ?? 'h-9 w-9'" />
  <span v-else class="shrink-0" :class="sizeClass ?? 'h-9 w-9'" role="img" :aria-label="group.name">
    <InitialsArt :name="group.name" :color-key="group.id ?? group.name" />
  </span>
</template>
