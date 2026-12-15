// One window for everything: sign-in, the app and every role. It is sized once, before it is shown, so it
// never changes size by itself. It can be resized or maximized but never below the normal size, and the
// chosen size is remembered on this computer.
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";

// The same as the main window in src-tauri/tauri.conf.json.
const NORMAL = { width: 1040, height: 640 };
const TITLE_BAR = 40; // the window's own title bar is not part of the size set here

interface Saved { width: number; height: number; maximized: boolean }
// Not under the data cache prefix: it belongs to the computer, so signing out keeps it.
const KEY = "oas-window";
// Older versions kept a size for each screen.
for (const view of ["main", "admin", "receiver"]) localStorage.removeItem(`${KEY}:${view}`);

function saved(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

let fitting = true; // sizes seen before fitWindow() has run are not the user's choice

/** Gives the window its size. Resolves to true if it was left maximized (do that once it is shown). */
export async function fitWindow() {
  try {
    const win = getCurrentWindow();
    // Never ask for more than the screen holds (a small laptop, or Windows scaling at 150%).
    const monitor = await currentMonitor();
    const screen = monitor?.workArea.size.toLogical(monitor.scaleFactor); // without the taskbar
    const minWidth = Math.min(NORMAL.width, screen?.width ?? Infinity);
    const minHeight = Math.min(NORMAL.height, (screen?.height ?? Infinity) - TITLE_BAR);
    const last = saved();
    // The minimum goes first, or a larger one from before would block shrinking.
    await win.setMinSize(new LogicalSize(minWidth, minHeight));
    // A size remembered from a bigger monitor must still fit this one.
    const width = Math.max(minWidth, Math.min(last?.width ?? 0, screen?.width ?? Infinity));
    const height = Math.max(minHeight, Math.min(last?.height ?? 0, screen?.height ?? Infinity));
    await win.setSize(new LogicalSize(width, height));
    await win.center();
    return !!last?.maximized;
  } finally {
    fitting = false;
  }
}

/** Forgets the chosen size, so the window opens at its normal size again. */
export function forgetWindowSizes() {
  localStorage.removeItem(KEY);
}

/** Remembers the size the user chooses. Returns a function that stops watching. */
export async function rememberWindowSize() {
  const win = getCurrentWindow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = async () => {
    if (fitting || (await win.isMinimized())) return;
    const maximized = await win.isMaximized();
    const size = (await win.innerSize()).toLogical(await win.scaleFactor());
    // While maximized, keep the size it had before so that restoring goes back to it.
    const before = saved();
    const next: Saved = maximized
      ? { width: before?.width ?? 0, height: before?.height ?? 0, maximized }
      : { width: Math.round(size.width), height: Math.round(size.height), maximized };
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  const stop = await win.onResized(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void save().catch((e) => console.warn("Could not save the window size", e)), 500);
  });
  return () => { clearTimeout(timer); stop(); };
}
