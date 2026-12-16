// "Remember me on this computer": the password is kept by Windows, in Credential Manager, never in the
// app's own files (src-tauri/src/lib.rs). Desktop app only, and only one sign-in at a time.
import { invoke } from "@tauri-apps/api/core";

export const canRemember = "__TAURI_INTERNALS__" in window;
const WHOSE = "shout.savedLogin"; // the username whose password Windows holds

// The saved password for this username, or "".
export async function savedPassword(username: string): Promise<string> {
  if (!canRemember || !username || localStorage.getItem(WHOSE) !== username) return "";
  try { return (await invoke<string | null>("read_login", { username })) ?? ""; }
  catch (e) { console.warn("Could not read the saved password", e); return ""; }
}

export async function forgetPassword() {
  const username = localStorage.getItem(WHOSE);
  if (!canRemember || !username) return;
  localStorage.removeItem(WHOSE);
  try { await invoke("forget_login", { username }); }
  catch (e) { console.warn("Could not remove the saved password", e); }
}

export async function rememberPassword(username: string, password: string) {
  if (!canRemember) return;
  if (localStorage.getItem(WHOSE) !== username) await forgetPassword(); // someone else's
  try {
    await invoke("save_login", { username, password });
    localStorage.setItem(WHOSE, username);
  } catch (e) { console.warn("Could not save the password", e); }
}
