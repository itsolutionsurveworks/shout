<script setup lang="ts" generic="T extends string">
// The app's dropdown: a soft pill with a chevron, like the profile button in the top bar, and its own
// list of choices (see lib/popover). Used instead of <select>, whose arrow can't be given any room.
import { computed } from "vue";
import { Check, ChevronDown } from "lucide-vue-next";
import { usePopover } from "../../lib/popover";

// The button takes the class and title given to the dropdown: with the list beside it, Vue would drop them.
defineOptions({ inheritAttrs: false });
const props = defineProps<{ options: readonly { value: T; label: string }[]; label: string; placeholder?: string; disabled?: boolean }>();
const model = defineModel<T>();
const chosen = computed(() => props.options.find((o) => o.value === model.value));

const { open, button, list, at, show, close, onKey } = usePopover("left");
const openList = () => void show(props.options.findIndex((o) => o.value === model.value));
function choose(value: T) {
  close();
  if (value !== model.value) model.value = value;
}
</script>

<template>
  <button ref="button" v-bind="$attrs" type="button" role="combobox" aria-haspopup="listbox" :aria-expanded="open" :aria-label="label" :disabled="disabled"
    class="flex h-control min-w-0 items-center justify-between gap-2 rounded-full bg-slate-100 pl-3.5 pr-3 text-left text-sm text-ink enabled:hover:bg-slate-200 disabled:text-ink-muted"
    @click="open ? close() : openList()" @keydown.down.prevent="openList" @keydown.up.prevent="openList">
    <span class="truncate" :class="chosen ? '' : 'text-ink-muted'">{{ chosen?.label ?? placeholder }}</span>
    <ChevronDown v-if="!disabled" class="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
  </button>
  <Teleport to="body">
    <template v-if="open">
      <div class="fixed inset-0 z-[55]" @click="close" />
      <div ref="list" role="listbox" :aria-label="label" :style="at" class="fixed z-[60] max-h-64 max-w-[320px] overflow-y-auto rounded-lg border border-line bg-surface py-1 text-ink shadow-lg" @keydown="onKey">
        <button v-for="o in options" :key="o.value" type="button" role="option" data-entry :aria-selected="o.value === model"
          class="flex w-full items-center justify-between gap-4 px-3 py-2 text-left text-sm hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
          :class="o.value === model ? 'font-medium' : ''" @click="choose(o.value)">
          <span class="truncate">{{ o.label }}</span>
          <Check class="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" :class="o.value === model ? '' : 'invisible'" aria-hidden="true" />
        </button>
      </div>
    </template>
  </Teleport>
</template>
