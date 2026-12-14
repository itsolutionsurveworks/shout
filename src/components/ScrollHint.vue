<script setup lang="ts">
// Scroll container with a hidden scrollbar. Used by the admin tables.
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <slot />
    </div>
  </div>
</template>
