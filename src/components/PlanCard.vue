<script setup lang="ts">
import { computed, ref } from "vue";
import { Copy, CreditCard } from "lucide-vue-next";
import AppButton from "./ui/AppButton.vue";
import { supabase } from "../lib/supabase";
import { org, room } from "../lib/org";

// The organization's plan and seat use, shown above the people list. The creator can open billing.
// The database enforces every limit; this only says where the organization stands.
const props = defineProps<{ orgId: string | null | undefined; seatsUsed: number; isOwner: boolean }>();

const plan = computed(() => org.value?.plans ?? null);
const full = computed(() => room.value.seats !== null && props.seatsUsed >= room.value.seats);
const seatText = computed(() => room.value.seats === null
  ? `${props.seatsUsed} seats used`
  : `${props.seatsUsed} of ${room.value.seats} seats used`);
const statusText = computed(() => {
  const o = org.value;
  if (!o || o.status === "active") return "";
  if (o.status === "canceled") return "Plan canceled. Shouting is switched off.";
  return room.value.shoutingBlocked ? "Payment overdue. Shouting is switched off." : "Payment overdue. Shouting stops soon.";
});

// "Manage billing": Stripe's own page, where seats, card, invoices and cancelling are handled.
// The app cannot open a browser yet, so the address is shown to copy.
const portalUrl = ref("");
const portalBusy = ref(false);
const portalError = ref("");
async function openBilling() {
  portalBusy.value = true;
  portalError.value = "";
  const { data, error } = await supabase.functions.invoke("billing-portal");
  portalBusy.value = false;
  if (error || !data?.url) {
    const res = (error as { context?: Response } | null)?.context;
    portalError.value = (res ? await res.json().then((j: { error?: string }) => j.error).catch(() => "") : "") || "Could not open billing. Try again.";
    return;
  }
  portalUrl.value = data.url;
  window.open(data.url, "_blank");
}
const copied = ref(false);
async function copyUrl() {
  try { await navigator.clipboard.writeText(portalUrl.value); copied.value = true; setTimeout(() => (copied.value = false), 2000); } catch { /* the field is selectable */ }
}

// The organization itself is kept live by the app (lib/org.ts).
</script>

<template>
  <div v-if="org" class="shrink-0 border-b border-line bg-surface-muted px-3 py-2 text-sm">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span class="font-medium text-slate-900">{{ org.name }}</span>
      <span class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{{ plan?.name ?? org.plan_key }} plan</span>
      <span class="text-xs tabular-nums" :class="full ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'">{{ seatText }}{{ full ? " (full)" : "" }}</span>
      <span v-if="statusText" class="text-xs text-red-600 dark:text-red-400">{{ statusText }}</span>
      <AppButton v-if="isOwner" variant="secondary" size="sm" class="ml-auto" :loading="portalBusy" @click="openBilling">
        <CreditCard class="h-3.5 w-3.5" aria-hidden="true" /> Manage billing
      </AppButton>
    </div>
    <p v-if="portalError" role="alert" class="mt-1 text-xs text-red-600 dark:text-red-400">{{ portalError }}</p>
    <div v-if="portalUrl" class="mt-2 flex items-center gap-1.5">
      <input :value="portalUrl" readonly aria-label="Billing address" class="h-control min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-xs" @focus="($event.target as HTMLInputElement).select()" />
      <AppButton variant="secondary" size="sm" @click="copyUrl"><Copy class="h-3.5 w-3.5" /> {{ copied ? "Copied" : "Copy" }}</AppButton>
      <span class="text-xs text-ink-muted">If it did not open, paste this into your browser.</span>
    </div>
  </div>
</template>
