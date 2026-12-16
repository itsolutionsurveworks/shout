// Opening a page in the person's own browser. Only Stripe's payment and billing pages are allowed
// (src-tauri/capabilities/default.json).
import { openUrl } from "@tauri-apps/plugin-opener";

// False when it could not be opened, so the screen can offer the address to copy.
export async function openInBrowser(url: string): Promise<boolean> {
  try {
    if ("__TAURI_INTERNALS__" in window) await openUrl(url);
    else window.open(url, "_blank", "noopener"); // in a plain browser (tests)
    return true;
  } catch (e) {
    console.warn("Could not open the browser", e);
    return false;
  }
}
