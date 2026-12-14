<script setup lang="ts">
import { avatarColor, initials } from "../../lib/avatar";
// Initials on a colored circle. Drawn as SVG so the letters scale with the avatar's size.
defineProps<{ name: string; colorKey: string }>();
</script>

<template>
  <svg viewBox="0 0 32 32" class="h-full w-full" aria-hidden="true">
    <circle cx="16" cy="16" r="16" :fill="avatarColor(colorKey)" />
    <text x="16" y="16" dy="0.35em" text-anchor="middle" fill="#fff" font-size="12" font-weight="600">{{ initials(name) }}</text>
  </svg>
</template>
