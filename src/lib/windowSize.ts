// Size of the main window. Signed in, it can be resized or maximized but never below the screen's normal
// size, and the chosen size is remembered per screen on this computer. The sign-in window stays fixed.
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";

export type ViewKey = "login" | "main" | "admin" | "receiver";

// Width, and height below the top bar.
const DEFAULT_CONTENT: Record<ViewKey, [number, number]> = {
  login: [340, 340],
  main: [900, 580],
  admin: [1040, 580],
  receiver: [450, 620],
};
const TITLE_BAR = 40; // the window's own title bar is not part of the size set here

interface Saved { width: number; height: number; maximized: boolean }
// Not under the data cache prefix: it belongs to the computer, so signing out keeps it.
const key = (view: ViewKey) => `oas-window:${view}`;
function saved(view: ViewKey): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(key(view)) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

let shown: ViewKey | null = null;
let fitting = false;
let queue: Promise<void> = Promise.resolve();

/** Applies the size for a screen. Calls run one after another; repeating the same screen does nothing. */
export function fitWindow(view: ViewKey, barHeight: number) {
  queue = queue.then(() => apply(view, barHeight)).catch((e) => console.warn("Window sizing failed", e));
  return queue;
}

async function apply(view: ViewKey, barHeight: number) {
  if (view === shown) return;
  shown = view;
  fitting = true;
  try {
    const win = getCurrentWindow();
    // Never ask for more than the screen holds (a small laptop, or Windows scaling at 150%).
    const monitor = await currentMonitor();
    const screen = monitor?.workArea.size.toLogical(monitor.scaleFactor); // without the taskbar
    const minWidth = Math.min(DEFAULT_CONTENT[view][0], screen?.width ?? Infinity);
    const minHeight = Math.min(DEFAULT_CONTENT[view][1] + barHeight, (screen?.height ?? Infinity) - TITLE_BAR);
    const last = view === "login" ? null : saved(view);
    if (await win.isMaximized()) await win.unmaximize();
    await win.setResizable(view !== "login");
    await win.setMaximizable(view !== "login");
    // The minimum goes first, or the previous screen's larger minimum would block shrinking.
    await win.setMinSize(new LogicalSize(minWidth, minHeight));
    let width = Math.max(minWidth, last?.width ?? 0);
    let height = Math.max(minHeight, last?.height ?? 0);
    // A size remembered from a bigger monitor must still fit this one.
    if (screen) {
      width = Math.max(minWidth, Math.min(width, screen.width));
      height = Math.max(minHeight, Math.min(height, screen.height));
    }
    await win.setSize(new LogicalSize(width, height));
    await win.center();
    if (last?.maximized) await win.maximize();
  } finally {
    fitting = false;
  }
}

/** Forgets the chosen sizes, so every screen opens at its normal size again. */
export function forgetWindowSizes() {
  for (const view of Object.keys(DEFAULT_CONTENT)) localStorage.removeItem(key(view as ViewKey));
}

/** Remembers the size the user chooses. Returns a function that stops watching. */
export async function rememberWindowSize() {
  const win = getCurrentWindow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = async () => {
    const view = shown;
    if (fitting || !view || view === "login" || (await win.isMinimized())) return;
    const maximized = await win.isMaximized();
    const size = (await win.innerSize()).toLogical(await win.scaleFactor());
    if (view !== shown) return;
    // While maximized, keep the size it had before so that restoring goes back to it.
    const before = saved(view);
    const next: Saved = maximized
      ? { width: before?.width ?? 0, height: before?.height ?? 0, maximized }
      : { width: Math.round(size.width), height: Math.round(size.height), maximized };
    localStorage.setItem(key(view), JSON.stringify(next));
  };
  const stop = await win.onResized(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void save().catch((e) => console.warn("Could not save the window size", e)), 500);
  });
  return () => { clearTimeout(timer); stop(); };
}
