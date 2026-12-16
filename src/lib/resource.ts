// Data fetched from the server, held in memory so that coming back to a screen shows it at once. It is fetched
// again only when it is older than its limit, was changed, or Refresh was pressed. Nothing here is written to
// disk: what must survive a restart is kept with cached() in cache.ts instead.
import { computed, ref, shallowRef, type ComputedRef, type Ref } from "vue";

export interface Resource<T> {
  data: Ref<T | null>;
  loading: ComputedRef<boolean>; // nothing to show yet, and it is on its way
  refreshing: Ref<boolean>;
  error: Ref<string>;            // why the last fetch failed; the data from before is still there
  ensure(): Promise<void>;       // fetch if there is nothing, or what there is has aged
  refresh(): Promise<void>;      // fetch now
  set(value: T): void;           // the app's own change, or a pushed one, applied without fetching
  invalidate(): void;            // fetch on the next ensure()
}

interface Entry extends Resource<unknown> {
  forget(): void;
}

const entries = new Map<string, Entry>();
let generation = 0; // goes up on sign-out: an answer asked for before it is thrown away

// The same key gives the same data everywhere, so `load` may depend on nothing but the key. It throws when
// it fails.
export function resource<T>(key: string, load: () => Promise<T>, { ttl }: { ttl: number }): Resource<T> {
  const found = entries.get(key);
  if (found) return found as unknown as Resource<T>;

  const data = shallowRef<T | null>(null);
  const error = ref("");
  const refreshing = ref(false);
  let fetchedAt = 0;
  let inFlight: Promise<void> | null = null;
  let asked = 0; // only the latest request may answer

  function refresh(): Promise<void> {
    const mine = ++asked;
    const born = generation;
    refreshing.value = true;
    inFlight = load().then(
      (value) => {
        if (mine !== asked || born !== generation) return;
        data.value = value;
        error.value = "";
        fetchedAt = Date.now();
      },
      (e: unknown) => {
        if (mine !== asked || born !== generation) return;
        error.value = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      },
    ).finally(() => {
      if (mine !== asked) return;
      inFlight = null;
      refreshing.value = false;
    });
    return inFlight;
  }

  const entry: Resource<T> & { forget(): void } = {
    data: data as Ref<T | null>,
    loading: computed(() => data.value === null && refreshing.value),
    refreshing,
    error,
    refresh,
    ensure() {
      if (inFlight) return inFlight;
      return data.value !== null && Date.now() - fetchedAt < ttl ? Promise.resolve() : refresh();
    },
    set(value) {
      data.value = value;
      error.value = "";
      if (!fetchedAt) fetchedAt = Date.now();
    },
    invalidate() { fetchedAt = 0; },
    forget() {
      asked++;
      inFlight = null;
      fetchedAt = 0;
      data.value = null;
      error.value = "";
      refreshing.value = false;
    },
  };
  entries.set(key, entry as unknown as Entry);
  return entry;
}

// Refresh button: what is not on screen is fetched again when next shown.
export function staleAll() {
  for (const e of entries.values()) e.invalidate();
}

// Signing out: nothing held here may be seen by the next person.
export function forgetResources() {
  generation++;
  for (const e of entries.values()) e.forget();
}
