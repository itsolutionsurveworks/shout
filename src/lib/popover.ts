// A small list that drops from a button: a row's menu, a dropdown's choices. It is drawn over the whole
// page (the caller teleports it), so a scrolling table can't cut it off, and it opens upward when there is
// no room below. Escape and a click outside close it; so does the page moving under it.
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useEscape } from "./dismiss";

export function usePopover(align: "left" | "right") {
  const open = ref(false);
  const button = ref<HTMLButtonElement | null>(null);
  const list = ref<HTMLElement | null>(null);
  const at = ref<Record<string, string>>({});
  const entries = () => [...(list.value?.querySelectorAll<HTMLButtonElement>("[data-entry]") ?? [])];

  // Opens with the cursor on entry number `current`.
  async function show(current = 0) {
    open.value = true;
    await nextTick();
    const from = button.value!.getBoundingClientRect();
    at.value = align === "left" ? { left: `${from.left}px`, minWidth: `${from.width}px` } : { right: `${innerWidth - from.right}px` };
    await nextTick(); // the width can change the height
    // A list wider than its button can run past the window's edge: push it back inside.
    const box = list.value!.getBoundingClientRect(), edge = 8;
    if (box.right > innerWidth - edge) at.value = { ...at.value, left: `${Math.max(edge, innerWidth - edge - box.width)}px`, right: "auto" };
    else if (box.left < edge) at.value = { ...at.value, left: `${edge}px`, right: "auto" };
    await nextTick();
    const height = list.value!.offsetHeight, below = from.bottom + 4;
    at.value = { ...at.value, top: `${below + height > innerHeight - 8 ? Math.max(8, from.top - 4 - height) : below}px` };
    await nextTick();
    entries()[Math.max(0, current)]?.focus();
  }
  function close() {
    open.value = false;
    button.value?.focus({ preventScroll: true });
  }

  // Arrows go round the list, Home and End jump, a letter finds the next entry that starts with it.
  // Tab closes and leaves the cursor on the button.
  function onKey(e: KeyboardEvent) {
    const all = entries(), at_ = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowDown" ? all[(at_ + 1) % all.length]
      : e.key === "ArrowUp" ? all[(at_ - 1 + all.length) % all.length]
        : e.key === "Home" ? all[0]
          : e.key === "End" ? all[all.length - 1]
            : e.key.length === 1 && e.key.trim() ? [...all.slice(at_ + 1), ...all.slice(0, at_ + 1)].find((b) => b.textContent!.trim().toLowerCase().startsWith(e.key.toLowerCase()))
              : undefined;
    if (e.key === "Tab") { e.preventDefault(); close(); }
    else if (to) { e.preventDefault(); to.focus(); }
  }

  useEscape(() => open.value, close);
  // The list does not follow its button. Scrolling inside the list is not the page moving.
  const gone = (e: Event) => { if (!(e.target instanceof Node && list.value?.contains(e.target))) open.value = false; };
  const listen = (on: boolean) => {
    const set = on ? window.addEventListener : window.removeEventListener;
    set("scroll", gone, true);
    set("resize", gone);
  };
  watch(open, listen);
  onBeforeUnmount(() => listen(false));

  return { open, button, list, at, show, close, onKey };
}
