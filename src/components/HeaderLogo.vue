<script setup lang="ts">
// The organization's own logo, in the middle of the top bar: the spot a message takes while there is one
// (see App.vue). The creator adds and changes it here; with no logo yet, nobody else sees anything. It
// arrives with the organization (lib/org.ts), so it is cached and changes live.
import { computed, ref, watch } from "vue";
import { ImagePlus, Pencil } from "lucide-vue-next";
import LogoDialog from "./orgs/LogoDialog.vue";
import { isDark } from "../lib/appearance";
import { org } from "../lib/org";
import { logoUrl } from "../lib/orgLogo";

const props = defineProps<{ canEdit: boolean; themed: boolean }>(); // themed: a seasonal theme colours the bar

// A logo made for a light background would vanish on a dark or coloured bar: it gets a white card there,
// unless the bar is just dark and there is a logo made for that.
const card = computed(() => props.themed || (isDark.value && !org.value?.logo_dark_path));
const path = computed(() => (isDark.value && !card.value ? org.value?.logo_dark_path : org.value?.logo_path) ?? null);
const broken = ref(false);
watch(path, () => { broken.value = false; });
const logo = computed(() => (path.value && !broken.value ? logoUrl(path.value) : ""));

const editing = ref(false);
const saved = (change: object) => { if (org.value) org.value = { ...org.value, ...change }; };
</script>

<template>
  <div data-header-logo class="flex min-w-0 max-w-full justify-center">
    <template v-if="org">
      <component :is="canEdit ? 'button' : 'span'" v-if="logo" data-logo class="group pointer-events-auto relative flex min-w-0 max-w-[240px] items-center rounded-lg"
        :class="card ? 'bg-paper px-3 py-0.5' : 'px-2'" v-bind="canEdit ? { type: 'button', 'aria-label': 'Change logo' } : {}"
        :title="canEdit ? `${org.name} · Change logo` : org.name" @click="editing = canEdit">
        <img :src="logo" :alt="org.name" class="max-h-8 min-w-0 max-w-full object-contain" @error="broken = true" />
        <Pencil v-if="canEdit" class="absolute -right-4 h-3.5 w-3.5 text-ink-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
      </component>
      <button v-else-if="canEdit" type="button" class="pointer-events-auto flex h-control min-w-0 items-center gap-2 rounded-full border border-dashed border-line bg-surface px-3 text-xs font-medium text-ink-muted hover:border-emerald-500 hover:text-ink"
        @click="editing = true"><ImagePlus class="h-4 w-4 shrink-0" aria-hidden="true" /><span class="truncate">Add your company logo</span></button>
      <LogoDialog v-if="canEdit" :open="editing" :org-id="org.id" :light="org.logo_path" :dark="org.logo_dark_path" @close="editing = false" @saved="saved" />
    </template>
  </div>
</template>
