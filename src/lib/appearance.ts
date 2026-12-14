// Light or dark. "system" follows Windows. The choice is kept on this computer (outside the data cache,
// so signing out does not reset it) and shared with the popup window.
import { ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { reapplyTheme } from "./themes";

export type Appearance = "system" | "light" | "dark";

const KEY = "oas-appearance";
const windowsIsDark = window.matchMedia("(prefers-color-scheme: dark)");
const desktop = "__TAURI_INTERNALS__" in window;

function stored(): Appearance {
  const value = localStorage.getItem(KEY);
  return value === "light" || value === "dark" ? value : "system";
}

export const appearance = ref<Appearance>(stored());
export const isDark = ref(false);

function apply() {
  isDark.value = appearance.value === "dark" || (appearance.value === "system" && windowsIsDark.matches);
  document.documentElement.classList.toggle("dark", isDark.value);
  reapplyTheme(); // the seasonal themes have their own dark colors
  // The title bar follows too.
  if (desktop) {
    getCurrentWindow().setTheme(appearance.value === "system" ? null : appearance.value)
      .catch((e) => console.warn("Could not set the window theme", e));
  }
}

/** Reads the choice again, in case another window changed it. */
export function syncAppearance() {
  appearance.value = stored();
  apply();
}

export function setAppearance(value: Appearance) {
  localStorage.setItem(KEY, value);
  syncAppearance();
}

/** Applies the choice and keeps following it. Call once, at startup. */
export function startAppearance() {
  windowsIsDark.addEventListener("change", apply);
  window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) syncAppearance(); });
  apply();
}
