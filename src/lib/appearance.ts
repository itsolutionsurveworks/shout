// Light or dark. "system" follows Windows. The choice is kept on this computer (outside the data cache,
// so signing out does not reset it) and shared with the popup window.
import { nextTick, ref } from "vue";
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

const SWITCH_MS = 500;

/** Switches light and dark, the new colors sweeping out in a circle from the button pressed. */
export function toggleAppearance(from: Element) {
  const next: Appearance = isDark.value ? "light" : "dark";
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still || !document.startViewTransition) return setAppearance(next);
  const box = from.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const root = document.documentElement;
  root.classList.add("mode-switching"); // turns off the browser's own cross-fade
  const transition = document.startViewTransition(async () => {
    setAppearance(next);
    await nextTick();
  });
  transition.ready
    .then(() => root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
      { duration: SWITCH_MS, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" }))
    .catch((e) => console.warn("Mode animation skipped", e?.message ?? e));
  transition.finished.finally(() => root.classList.remove("mode-switching"));
}

/** Applies the choice and keeps following it. Call once, at startup. */
export function startAppearance() {
  windowsIsDark.addEventListener("change", apply);
  window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) syncAppearance(); });
  apply();
}
