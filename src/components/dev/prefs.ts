// What the developer panel was left on. Kept on this computer only, outside the data cache, so
// signing out does not reset it.
import { reactive, watch } from "vue";

export type Tool = "releases" | "broadcast" | "requests" | "test" | "connection" | "device";
interface Prefs { tool: Tool; logOpen: boolean; logHeight: number }

const KEY = "oas-dev";
function stored(): Partial<Prefs> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
  } catch {
    return {};
  }
}

export const devPrefs = reactive<Prefs>({ tool: "releases", logOpen: true, logHeight: 160, ...stored() });
watch(devPrefs, (value) => localStorage.setItem(KEY, JSON.stringify(value)));
