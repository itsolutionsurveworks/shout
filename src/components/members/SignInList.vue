<script setup lang="ts">
// Sign-ins Shout has just made, with their passwords, and copying them. The one look for this wherever a
// password is shown: after adding people, a new password, a new organization. Passwords can't be read
// again later, so `copied` tells whoever is showing them that they have been taken.
import { ref } from "vue";
import { Check, ClipboardCopy } from "lucide-vue-next";
import AppButton from "../ui/AppButton.vue";
import { credentialsText } from "../../lib/members";

const props = defineProps<{ rows: { full_name: string; username: string; password: string }[] }>();
const emit = defineEmits<{ copied: [] }>();

const done = ref(false);
const failed = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
// One sign-in is copied as username and password; a list with the names, to paste into a spreadsheet.
async function copy() {
  const one = props.rows.length === 1 ? props.rows[0] : null;
  try {
    await navigator.clipboard.writeText(one ? `${one.username}\t${one.password}` : credentialsText(props.rows));
    done.value = true;
    failed.value = false;
    clearTimeout(timer);
    timer = setTimeout(() => (done.value = false), 2000);
    emit("copied");
  } catch { failed.value = true; } // it can still be selected and copied by hand
}
</script>

<template>
  <div>
    <!-- One: a card. Many: a table. -->
    <dl v-if="rows.length === 1" class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl border border-line bg-surface-muted px-4 py-3 text-sm">
      <dt class="text-ink-muted">Name</dt><dd class="truncate">{{ rows[0].full_name }}</dd>
      <dt class="text-ink-muted">Username</dt><dd class="select-all font-medium">{{ rows[0].username }}</dd>
      <dt class="text-ink-muted">Password</dt><dd class="select-all font-mono" data-password>{{ rows[0].password }}</dd>
    </dl>
    <div v-else class="overflow-hidden rounded-xl border border-line">
      <table class="w-full table-fixed text-sm">
        <thead class="bg-surface-muted">
          <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
            <th class="w-[38%] px-3 py-2 font-medium">Name</th>
            <th class="w-[28%] px-2 py-2 font-medium">Username</th>
            <th class="px-2 py-2 font-medium">Password</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.username" class="border-t border-line-soft">
            <td class="truncate px-3 py-1.5">{{ r.full_name }}</td>
            <td class="select-all truncate px-2 py-1.5">{{ r.username }}</td>
            <td class="select-all truncate px-2 py-1.5 font-mono" data-password>{{ r.password }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="mt-3 flex items-center gap-2">
      <AppButton variant="secondary" size="sm" @click="copy">
        <component :is="done ? Check : ClipboardCopy" class="h-3.5 w-3.5" /> {{ done ? "Copied" : rows.length === 1 ? "Copy" : "Copy all" }}
      </AppButton>
      <slot />
      <span v-if="failed" role="alert" class="text-xs text-red-600 dark:text-red-400">Couldn't copy. Select the text and copy it by hand.</span>
    </div>
  </div>
</template>
