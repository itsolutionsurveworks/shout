import { ref } from "vue";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getBundleType } from "@tauri-apps/api/app";

const CHECK_EVERY_MS = 60 * 60 * 1000;
const IDLE_CHECK_MS = 5_000;
// The popup keeps the number of unanswered shouts here, so the main window does not restart under them.
export const SHOUT_OPEN_KEY = "oas-shout-open";

// "ready" means a newer release was downloaded: it is installing, or waiting to (see updateWaiting).
// "error" means the check, download or install failed.
export type UpdateStatus = "up-to-date" | "ready" | "error";

// What the update check is doing right now, e.g. "Checking for updates…" or "Downloading 0.1.8 · 42%".
// Null when idle. The header status line shows it while it is set.
export const updateActivity = ref<string | null>(null);
// Result of the last finished check, shown in the header until the next check. Null when up to date.
export const updateNotice = ref<{ text: string; error: boolean } | null>(null);
// A downloaded release that is not installed yet. `asks`: Windows will ask for permission (MSI installs),
// so it waits for a click. Otherwise it goes in by itself as soon as the app is not in use.
export const updateWaiting = ref<{ version: string; asks: boolean } | null>(null);

let timer: ReturnType<typeof setInterval> | undefined;
let waiter: ReturnType<typeof setInterval> | undefined;
let inFlight: Promise<UpdateStatus> | null = null;
let pending: Update | null = null;
let lastCheck = 0;

// Looks for a newer release on GitHub and downloads it. Only one check runs at a time; a second caller
// joins the running one. `quiet`: a background check, whose failure is not worth a message.
export function checkForUpdates(quiet = false): Promise<UpdateStatus> {
  if (!("__TAURI_INTERNALS__" in window)) return Promise.resolve("error");
  inFlight ??= runCheck(quiet).finally(() => {
    inFlight = null;
    updateActivity.value = null;
  });
  return inFlight;
}

// For moments when a push may have been missed (reconnected, woken up): look again unless just looked.
export function checkIfStale(maxAgeMs: number) {
  if (Date.now() - lastCheck > maxAgeMs) void checkForUpdates(true);
}

async function runCheck(quiet: boolean): Promise<UpdateStatus> {
  try {
    // Already downloaded (still waiting, or an install that failed): no need to fetch it again.
    if (pending) {
      await offer(pending);
      return "ready";
    }
    lastCheck = Date.now();
    updateActivity.value = "Checking for updates…";
    console.info("Checking for updates");
    const update = await check();
    if (!update) {
      console.info("Up to date");
      updateNotice.value = null;
      return "up-to-date";
    }
    console.info(`Update ${update.version} found (current ${update.currentVersion})`);
    updateActivity.value = `Downloading ${update.version}…`;
    let total = 0;
    let received = 0;
    await update.download((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
        console.info(`Downloading ${update.version}: ${total ? `${total} bytes` : "unknown size"}`);
      } else if (event.event === "Progress") {
        received += event.data.chunkLength;
        const percent = total ? Math.floor((received / total) * 100) : null;
        updateActivity.value = `Downloading ${update.version}${percent === null ? "" : ` · ${percent}%`}`;
      } else {
        console.info(`Downloaded ${update.version}`);
      }
    });
    pending = update;
    updateNotice.value = null;
    await offer(update);
    return "ready";
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error("Update check failed", e);
    if (!quiet) updateNotice.value = { text: `Update check failed: ${reason}`, error: true };
    return "error";
  }
}

// An MSI install is for the whole PC, so Windows asks for permission, and the app has already closed by
// then: if nobody is there to say yes, it stays closed. Those wait for a click.
async function offer(update: Update): Promise<void> {
  const kind = await getBundleType().catch(() => null);
  const asks = String(kind) === "msi";
  updateWaiting.value = { version: update.version, asks };
  if (asks) return;
  if (!inUse()) return installUpdate();
  waiter ??= setInterval(() => { if (!inUse()) void installUpdate(); }, IDLE_CHECK_MS);
}

// A shout is waiting for an answer, or something is being typed in this window.
function inUse(): boolean {
  if (Number(localStorage.getItem(SHOUT_OPEN_KEY)) > 0) return true;
  const el = document.activeElement;
  return document.hasFocus() && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !!el.value.trim();
}

// Installs the downloaded release and restarts the app.
export async function installUpdate(): Promise<void> {
  clearInterval(waiter);
  waiter = undefined;
  const update = pending;
  if (!update) return;
  pending = null;
  updateWaiting.value = null;
  try {
    console.info(`Installing update ${update.version}`);
    updateActivity.value = `Installing ${update.version}…`;
    await update.install();
    await relaunch();
  } catch (e) {
    console.error("Update install failed", e);
    pending = update;
    const reason = e instanceof Error ? e.message : String(e);
    updateNotice.value = { text: `Install failed: ${reason}`, error: true };
  } finally {
    updateActivity.value = null;
  }
}

export function startUpdateChecks() {
  void checkForUpdates(true);
  timer ??= setInterval(() => void checkForUpdates(true), CHECK_EVERY_MS);
}

export function stopUpdateChecks() {
  clearInterval(timer);
  clearInterval(waiter);
  timer = waiter = undefined;
}
