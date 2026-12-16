<script lang="ts">
import type { Component } from "vue";
export interface MenuItem { label: string; icon: Component; run: () => void; danger?: boolean }
</script>

<script setup lang="ts">
// The ⋯ button at the end of a table row, and its menu (see lib/popover). Items marked `danger` are red
// and set apart by a line.
import { Ellipsis } from "lucide-vue-next";
import { usePopover } from "../../lib/popover";

defineProps<{ label: string; items: MenuItem[] }>();

const { open, button, list, at, show, close, onKey } = usePopover("right");
// The button has the focus again before the item runs, so a dialog it opens can give it back.
function choose(item: MenuItem) {
  close();
  item.run();
}
</script>

<template>
  <button ref="button" type="button" class="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-slate-100 hover:text-ink"
    :aria-label="label" title="More actions" aria-haspopup="menu" :aria-expanded="open" @click="open ? close() : show()">
    <Ellipsis class="h-4 w-4" />
  </button>
  <Teleport to="body">
    <template v-if="open">
      <div class="fixed inset-0 z-[55]" @click="close" />
      <div ref="list" role="menu" :style="at" class="fixed z-[60] w-52 rounded-lg border border-line bg-surface py-1 text-ink shadow-lg" @keydown="onKey">
        <template v-for="item in items" :key="item.label">
          <div v-if="item.danger" class="my-1 border-t border-line-soft" />
          <button type="button" role="menuitem" data-entry class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm focus:outline-none"
            :class="item.danger ? 'text-red-600 hover:bg-red-50 focus:bg-red-50 dark:text-red-400' : 'hover:bg-slate-100 focus:bg-slate-100'"
            @click="choose(item)">
            <component :is="item.icon" class="h-4 w-4 shrink-0" :class="item.danger ? '' : 'text-ink-muted'" />{{ item.label }}
          </button>
        </template>
      </div>
    </template>
  </Teleport>
</template>
