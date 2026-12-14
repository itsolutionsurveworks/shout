// What the developer panel was left on. Kept on this computer only, outside the data cache, so
// signing out does not reset it.
import { reactive, watch } from "vue";

export type Tool = "releases" | "broadcast" | "test";

const KEY = "oas-dev";
function stored() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as { tool?: Tool };
  } catch {
    return {};
  }
}

export const devPrefs = reactive<{ tool: Tool }>({ tool: "releases", ...stored() });
watch(devPrefs, (value) => localStorage.setItem(KEY, JSON.stringify(value)));
