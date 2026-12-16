<script setup lang="ts">
// Scroll container with a hidden scrollbar. Used by the admin tables.
import { vKeepScroll } from "../lib/keepScroll";
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div v-keep-scroll class="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [&>*]:shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <slot />
    </div>
  </div>
</template>
