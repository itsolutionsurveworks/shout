// v-keep-scroll: a list is where you left it when you come back to it. A screen that is kept alive (or hidden)
// loses its scroll position when it leaves the page; this puts it back when it is shown again. With `.end`, for
// a chat, one that was at its end stays at the end, so what arrived meanwhile is in view.
import type { Directive } from "vue";

const NEAR_END = 40;

interface Kept { top: number; atEnd: boolean; shown: boolean; observer: ResizeObserver; onScroll: () => void }
const kept = new WeakMap<HTMLElement, Kept>();

export const vKeepScroll: Directive<HTMLElement> = {
  mounted(el, { modifiers }) {
    const state: Kept = {
      top: 0, atEnd: !!modifiers.end, shown: el.clientHeight > 0,
      // Scrolling while hidden (the browser resetting it) is not the person's doing.
      onScroll: () => {
        if (!el.clientHeight) return;
        state.top = el.scrollTop;
        state.atEnd = !!modifiers.end && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
      },
      observer: new ResizeObserver(() => {
        const shown = el.clientHeight > 0;
        if (shown && !state.shown) el.scrollTop = state.atEnd ? el.scrollHeight : state.top;
        state.shown = shown;
      }),
    };
    el.addEventListener("scroll", state.onScroll, { passive: true });
    state.observer.observe(el);
    kept.set(el, state);
  },
  unmounted(el) {
    const state = kept.get(el);
    if (!state) return;
    el.removeEventListener("scroll", state.onScroll);
    state.observer.disconnect();
  },
};
