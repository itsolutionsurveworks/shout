<script setup lang="ts">
import { computed } from "vue";
import type { Profile } from "../../lib/supabase";
import { budgetBlocked, GET_BUDGET_PER_HOUR, netStats, resetNetStats } from "../../lib/netstats";
import { allOrgs } from "../../lib/outside";
import { byOrg, scope } from "./orgs";
import { kb } from "./format";
import type { Live } from "./live";

const props = defineProps<{ users: Profile[]; online: Set<string>; myOrg: string | null; live: Live }>();
// Ids in channel names are cut to their first part; the full name is in the tooltip.
const short = (topic: string) => topic.replace(/([0-9a-f]{8})-[0-9a-f-]{27}/g, "$1");

const traffic = computed(() => Object.entries(netStats.value)
  .map(([key, v]) => ({ key, ...v }))
  .sort((a, b) => b.bytes - a.bytes));
const here = computed(() => props.users
  .filter((u) => props.online.has(u.id))
  .sort((a, b) => a.full_name.localeCompare(b.full_name)));
// All organizations: one line of names for each.
const lines = computed(() => (scope.value || !allOrgs.value.length
  ? [{ id: "", name: "", items: here.value }]
  : byOrg(here.value, (u) => u.org_id, props.myOrg)));
</script>

<template>
  <div class="min-h-0 flex-1 overflow-auto">
    <div class="grid grid-cols-2 border-b border-line-soft">
      <section class="min-w-0 border-r border-line-soft">
        <h2 class="border-b border-line-soft px-3 py-2 font-semibold">Live updates</h2>
        <dl class="dev-pairs dev-states">
          <dt>Socket</dt>
          <dd :class="live.socket === 'open' ? 'text-emerald-700 dark:text-slate-800' : 'text-amber-700 dark:text-amber-300'">{{ live.socket }}</dd>
          <template v-for="c in live.channels" :key="c.topic">
            <dt class="truncate font-mono" :title="c.topic">{{ short(c.topic) }}</dt>
            <dd :class="c.state === 'joined' ? 'text-emerald-700 dark:text-slate-800' : 'text-amber-700 dark:text-amber-300'">{{ c.state }}</dd>
          </template>
        </dl>
      </section>

      <div class="min-w-0 divide-y divide-line-soft">
        <section>
          <h2 class="border-b border-line-soft px-3 py-2 font-semibold">Limits</h2>
          <dl class="dev-pairs">
            <dt>Server back-off</dt>
            <dd :class="live.pauseSeconds ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'">
              {{ live.pauseSeconds ? `reads paused ${live.pauseSeconds} s` : "none" }}
            </dd>
            <dt>Reads this hour</dt>
            <dd>{{ GET_BUDGET_PER_HOUR - live.readsLeft }} of {{ GET_BUDGET_PER_HOUR }}</dd>
            <dt>Reads blocked</dt>
            <dd :class="budgetBlocked ? 'text-red-600 dark:text-red-400' : ''">{{ budgetBlocked }}</dd>
          </dl>
        </section>
        <section>
          <h2 class="border-b border-line-soft px-3 py-2 font-semibold">Online now · {{ scope ? here.length : online.size }}</h2>
          <p v-if="!here.length" class="px-3 py-2">Nobody</p>
          <template v-else>
            <p v-for="l in lines" :key="l.id" class="px-3 py-1 first-of-type:pt-2 last:pb-2">
              <span v-if="l.name" class="font-semibold">{{ l.name }} · {{ l.items.length }}: </span>{{ l.items.map((u) => u.full_name).join(", ") }}
            </p>
          </template>
        </section>
      </div>
    </div>

    <section class="border-b border-line-soft">
      <h2 class="flex items-center justify-between border-b border-line-soft px-3 py-1.5 font-semibold">
        Traffic since launch
        <button type="button" class="rounded px-2 py-0.5 font-normal text-ink-muted hover:text-ink" @click="resetNetStats">Reset</button>
      </h2>
      <table v-if="traffic.length" class="w-full text-left font-mono text-xs">
        <tbody>
          <tr v-for="r in traffic" :key="r.key" class="border-b border-line-soft last:border-0">
            <td class="max-w-0 truncate px-3 py-1" :title="r.key">{{ r.key }}</td>
            <td class="w-16 px-3 py-1 text-right tabular-nums text-ink-muted">{{ r.requests }} ×</td>
            <td class="w-24 px-3 py-1 text-right tabular-nums">{{ kb(r.bytes) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="px-3 py-2 text-ink-muted">No requests yet.</p>
    </section>
  </div>
</template>
