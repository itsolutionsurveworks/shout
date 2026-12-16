<script lang="ts">
import type { InjectionKey } from "vue";
// What the tile needs from the Manage page. It sits left of the search box on each of its screens, so
// this is handed down rather than passed through every one of them.
export const ORG_CARD: InjectionKey<{ seatsUsed: number; isOwner: boolean }> = Symbol("org-card");
</script>

<script setup lang="ts">
// The organization's initials, left of the search box on the Manage screens. Pointing at them names it with
// its plan and seat use; clicking opens a card with the details, and billing for the creator. The database enforces every limit; this
// only says where the organization stands. The organization itself is kept live by the app (lib/org.ts).
import { computed, inject, onDeactivated, ref } from "vue";
import { Copy, CreditCard } from "lucide-vue-next";
import AppButton from "./ui/AppButton.vue";
import { supabase } from "../lib/supabase";
import { org, room } from "../lib/org";
import { openInBrowser } from "../lib/browser";
import { initials } from "../lib/avatar";
import { usePopover } from "../lib/popover";

const page = inject(ORG_CARD)!;

const { open, button, list, at, show, close } = usePopover("left");
onDeactivated(() => { open.value = false; }); // the card is drawn outside this view, so leaving has to close it

const planName = computed(() => org.value?.plans?.name ?? org.value?.plan_key ?? "");
const seats = computed(() => room.value.seats);
const full = computed(() => seats.value !== null && page.seatsUsed >= seats.value);
const usage = computed(() => (seats.value === null
  ? `${page.seatsUsed} ${page.seatsUsed === 1 ? "person" : "people"}`
  : `${page.seatsUsed} of ${seats.value} seats`));

// What is wrong, if anything: a few words for the menu, a sentence for the card.
const trouble = computed<{ short: string; long: string } | null>(() => {
  const o = org.value;
  if (o?.suspended_at) return { short: "Suspended", long: "Suspended. Shouting is switched off." };
  if (o?.status === "canceled") return { short: "Plan canceled", long: "Plan canceled. Shouting is switched off." };
  if (o?.status === "past_due") {
    return { short: "Payment overdue", long: room.value.shoutingBlocked ? "Payment overdue. Shouting is switched off." : "Payment overdue. Shouting stops soon." };
  }
  return full.value ? { short: `${usage.value} (full)`, long: "Every seat is taken." } : null;
});
const line = computed(() => trouble.value?.short ?? `${planName.value} · ${usage.value}`);

// Only an organization that signed up and paid has a subscription to manage; sign-up records its billing email.
const subscribed = computed(() => !!org.value?.billing_email);

// "Manage billing": Stripe's own page, where seats, card, invoices and cancelling are handled.
// The address is shown only if the browser could not be opened.
const portalUrl = ref("");
const portalBusy = ref(false);
const portalError = ref("");
async function openBilling() {
  portalBusy.value = true;
  portalError.value = "";
  portalUrl.value = "";
  const { data, error } = await supabase.functions.invoke("billing-portal");
  portalBusy.value = false;
  if (error || !data?.url) {
    const res = (error as { context?: Response } | null)?.context;
    portalError.value = (res ? await res.json().then((j: { error?: string }) => j.error).catch(() => "") : "") || "Could not open billing. Try again.";
    return;
  }
  if (!(await openInBrowser(data.url))) portalUrl.value = data.url;
}
const copied = ref(false);
async function copyUrl() {
  try { await navigator.clipboard.writeText(portalUrl.value); copied.value = true; setTimeout(() => (copied.value = false), 2000); } catch { /* the field is selectable */ }
}
</script>

<template>
  <div v-if="org" class="shrink-0">
    <button ref="button" type="button" data-org class="group relative flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-xs font-semibold text-emerald-800 hover:brightness-110 dark:text-emerald-400"
      aria-haspopup="dialog" :aria-expanded="open" :aria-label="`${org.name}, ${planName} plan, ${usage}${trouble ? `. ${trouble.long}` : ''}`"
      @click="open ? close() : show()">
      <span aria-hidden="true">{{ initials(org.name) }}</span>
      <span v-if="trouble" data-trouble class="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-red-500" />
      <span v-if="!open" role="tooltip" class="pointer-events-none absolute left-0 top-full z-30 mt-2 whitespace-nowrap rounded-md bg-neutral-800 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        {{ org.name }} · {{ line }}
      </span>
    </button>

    <Teleport to="body">
      <template v-if="open">
        <div class="fixed inset-0 z-[55]" @click="close" />
        <div ref="list" role="dialog" aria-label="Organization" :style="at" class="fixed z-[60] w-64 rounded-lg border border-line bg-surface p-3 text-sm text-ink shadow-lg">
          <p class="break-words font-semibold text-slate-900">{{ org.name }}</p>
          <p class="text-xs text-ink-muted">{{ planName }} plan</p>
          <div class="mt-2 border-t border-line-soft pt-2">
            <p class="flex items-center justify-between gap-3">
              <span class="text-ink-muted">{{ seats === null ? "People" : "Seats used" }}</span>
              <span class="tabular-nums">{{ seats === null ? page.seatsUsed : `${page.seatsUsed} of ${seats}` }}</span>
            </p>
            <div v-if="seats !== null" class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
              <div class="h-full rounded-full" :class="full ? 'bg-red-500' : 'bg-emerald-600'" :style="{ width: `${Math.min(100, (page.seatsUsed / seats) * 100)}%` }" />
            </div>
          </div>
          <p v-if="trouble" class="mt-2 text-xs text-red-600 dark:text-red-400">{{ trouble.long }}</p>
          <template v-if="subscribed">
            <AppButton v-if="page.isOwner" data-entry variant="secondary" size="sm" class="mt-3 w-full" :loading="portalBusy" @click="openBilling">
              <CreditCard class="h-3.5 w-3.5" aria-hidden="true" /> Manage billing
            </AppButton>
            <p v-else class="mt-2 text-xs text-ink-muted">The creator manages billing.</p>
          </template>
          <p v-if="portalError" role="alert" class="mt-2 text-xs text-red-600 dark:text-red-400">{{ portalError }}</p>
          <div v-if="portalUrl" class="mt-2 space-y-1.5">
            <p class="text-xs text-ink-muted">Your browser did not open. Paste this into it.</p>
            <div class="flex items-center gap-1.5">
              <input :value="portalUrl" readonly aria-label="Billing address" class="h-control min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-xs" @focus="($event.target as HTMLInputElement).select()" />
              <AppButton variant="secondary" size="sm" @click="copyUrl"><Copy class="h-3.5 w-3.5" /> {{ copied ? "Copied" : "Copy" }}</AppButton>
            </div>
          </div>
        </div>
      </template>
    </Teleport>
  </div>
</template>
