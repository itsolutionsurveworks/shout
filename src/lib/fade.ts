// Changes what a card shows the same way the sign-in card changes views: fade out, change, fade in.
import { nextTick } from "vue";

export async function fadeTo(el: HTMLElement, change: () => void) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!still) await el.animate({ opacity: 0 }, { duration: 140, fill: "forwards" }).finished;
  change();
  await nextTick();
  if (still) return;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 160, fill: "backwards" }); // after the height
}
