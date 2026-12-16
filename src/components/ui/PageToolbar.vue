<script setup lang="ts">
// The strip on top of a Manage page: the organization's tile, the search box at its full width, then what
// filters the list, and at the far end what else can be done. It is a form, so a search that runs on
// request (`action`) is sent by Enter or by the button in the box.
import OrgCard from "../OrgCard.vue";
import SearchBox from "./SearchBox.vue";

const model = defineModel<string>({ required: true });
defineProps<{ placeholder: string; action?: string; busy?: boolean; noTile?: boolean }>();
defineEmits<{ search: [] }>();
</script>

<template>
  <form class="flex shrink-0 items-center gap-2 border-b border-line p-2" @submit.prevent="$emit('search')">
    <OrgCard v-if="!noTile" />
    <SearchBox v-model="model" :placeholder="placeholder" :action="action" :busy="busy" class="w-[271px]" />
    <slot />
    <div class="ml-auto flex shrink-0 items-center gap-2"><slot name="end" /></div>
  </form>
</template>
