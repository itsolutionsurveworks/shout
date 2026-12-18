<script setup lang="ts">
import { Building2, ImageIcon, KeyRound, UserPlus } from "lucide-vue-next";
import type { Release } from "../lib/changelog";

// One release as the What's new card shows it: the big news as cards, then what else changed in short lists.
defineProps<{ release: Release }>();

const icons = { building: Building2, image: ImageIcon, key: KeyRound, users: UserPlus };
// Only the accent colour and neutrals, so both modes keep their one accent.
const groups = [
  { key: "added", label: "New", tag: "bg-emerald-50 text-emerald-700" },
  { key: "changed", label: "Improved", tag: "bg-slate-100 text-slate-700" },
  { key: "fixed", label: "Fixed", tag: "border border-line text-ink-muted" },
] as const;
</script>

<template>
  <div class="space-y-5">
    <ul v-if="release.highlights?.length" class="space-y-2.5" aria-label="Highlights">
      <li v-for="h in release.highlights" :key="h.title" data-highlight
        class="flex items-start gap-3 rounded-xl border border-line-soft bg-surface-muted p-3">
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
          <component :is="icons[h.icon]" class="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-ink">{{ h.title }}</p>
          <p class="mt-0.5 text-sm text-slate-600">{{ h.text }}</p>
        </div>
      </li>
    </ul>
    <template v-for="g in groups" :key="g.key">
      <section v-if="release[g.key]?.length" :data-group="g.key">
        <span class="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold" :class="g.tag">{{ g.label }}</span>
        <ul class="mt-2 space-y-1.5 text-sm text-slate-600">
          <li v-for="item in release[g.key]" :key="item" class="flex gap-2">
            <span class="mt-2 h-1 w-1 shrink-0 rounded-full bg-slate-400" aria-hidden="true" />
            <span class="min-w-0">{{ item }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
