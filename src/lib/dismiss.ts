import { nextTick, onBeforeUnmount, watch, type Ref } from "vue";

// Open layers (dialogs, side panels, popovers, menus), newest last. Escape closes only the top one,
// so a dialog over a panel closes first.
const layers: (() => void)[] = [];

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || !layers.length) return;
  e.preventDefault();
  layers[layers.length - 1]();
});

// Escape calls `close` while `isOpen()` is true.
export function useEscape(isOpen: () => boolean, close: () => void) {
  const layer = () => close();
  const remove = () => {
    const i = layers.indexOf(layer);
    if (i !== -1) layers.splice(i, 1);
  };
  watch(isOpen, (open) => {
    remove();
    if (open) layers.push(layer);
  }, { immediate: true });
  onBeforeUnmount(remove);
}

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])";

// A modal dialog: Escape closes it, Tab stays inside, focus moves in when it opens and returns to
// whatever opened it when it closes.
export function useDialog(panel: Ref<HTMLElement | null>, isOpen: () => boolean, close: () => void) {
  useEscape(isOpen, close);
  let opener: HTMLElement | null = null;
  const restore = () => {
    opener?.focus?.();
    opener = null;
  };
  function trap(e: KeyboardEvent) {
    if (e.key !== "Tab" || !panel.value) return;
    const items = [...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return e.preventDefault();
    const first = items[0], last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === panel.value)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  }
  watch(isOpen, async (open) => {
    if (!open) {
      document.removeEventListener("keydown", trap);
      return restore();
    }
    opener = document.activeElement as HTMLElement | null;
    document.addEventListener("keydown", trap);
    await nextTick();
    // The default button if the dialog marks one, otherwise the dialog itself (no stray focus ring).
    (panel.value?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.value)?.focus();
  }, { immediate: true });
  onBeforeUnmount(() => {
    document.removeEventListener("keydown", trap);
    restore();
  });
}
