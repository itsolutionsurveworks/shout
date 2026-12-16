import { ref, watch, type Ref } from "vue";

// Last-known-data cache. Every cached ref starts with the value saved on the previous run,
// so screens paint immediately; the normal loaders then replace it when fresh data arrives.
// Bump CACHE_VERSION if a stored shape changes, or stored data has to be fetched again: older entries
// are then deleted at startup.
// v2 and v3: messages copied to the new database were garbled and repaired there; a PC that saved them
// before the repair has to fetch them again.
const CACHE_VERSION = "v3";
const PREFIX = `oas-cache:${CACHE_VERSION}:`;
const SAVE_DELAY_MS = 300;

// No longer saved: every organization's people and names are now kept in memory only (lib/outside.ts).
const RETIRED = ["dev:people", "dev:orgs", "fetched:dev:people"];
// Can be fetched again, so these make room when the store is full. Largest first.
const DISPOSABLE = ["admin:logs", "outsiders", "directory:people"];

for (const k of Object.keys(localStorage)) {
  if (k.startsWith("oas-cache:") && (!k.startsWith(PREFIX) || RETIRED.includes(k.slice(PREFIX.length)))) localStorage.removeItem(k);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const others = DISPOSABLE.map((name) => PREFIX + name).filter((k) => k !== key)
    .sort((a, b) => (localStorage.getItem(b)?.length ?? 0) - (localStorage.getItem(a)?.length ?? 0));
  for (;;) {
    try {
      localStorage.setItem(key, text);
      return;
    } catch (e) {
      const next = others.shift();
      if (!next) {
        // Still no room, or no storage at all: keep working with the data in memory.
        console.warn("Cache write failed", key, e);
        return;
      }
      // Its "fetched" mark goes too, so it is read again and not taken for current.
      localStorage.removeItem(next);
      localStorage.removeItem(FETCHED_PREFIX + next.slice(PREFIX.length));
    }
  }
}

// A ref that is restored from localStorage and saved back whenever it changes (debounced).
export function cached<T>(name: string, fallback: T): Ref<T> {
  const key = PREFIX + name;
  const state = ref(read<T>(key, fallback)) as Ref<T>;
  watch(state, (value) => {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      write(key, value);
    }, SAVE_DELAY_MS));
  }, { deep: true });
  return state;
}

// Read a stored value outside a component (used before the views exist, e.g. at startup).
export function readCache<T>(name: string, fallback: T): T {
  return read<T>(PREFIX + name, fallback);
}

// What is saved, for the developer panel: one entry per item, with when it was last fetched.
export function cacheEntries(): { name: string; bytes: number; fetchedAt: number | null }[] {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(PREFIX) && !k.startsWith(FETCHED_PREFIX))
    .map((k) => {
      const name = k.slice(PREFIX.length);
      return {
        name,
        bytes: new Blob([localStorage.getItem(k) ?? ""]).size,
        fetchedAt: Number(localStorage.getItem(FETCHED_PREFIX + name)) || null,
      };
    })
    .sort((a, b) => b.bytes - a.bytes);
}

// Drop everything this app has cached. Called on sign-out so the next person on this machine
// never sees the previous account's data, and pending saves can't write it back.
export function clearCache() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}

// Freshness windows. A loader calls markFetched(name) when it succeeds; startup and "app became active"
// refreshes call isFresh(name, ttl) and skip the request while the cached copy is still young.
// The manual Refresh button never checks this, so it always fetches. Cleared with the cache on sign-out.
const FETCHED_PREFIX = `${PREFIX}fetched:`;
export function markFetched(name: string) {
  try { localStorage.setItem(FETCHED_PREFIX + name, String(Date.now())); } catch { /* storage unavailable */ }
}
export function isFresh(name: string, ttlMs: number): boolean {
  const at = Number(localStorage.getItem(FETCHED_PREFIX + name));
  return at > 0 && Date.now() - at < ttlMs;
}
export const MINUTES = 60_000;
