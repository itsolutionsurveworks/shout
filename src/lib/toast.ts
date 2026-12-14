import { onBeforeUnmount, ref } from "vue";

// A short message at the bottom of a view. Render it with <AppToast :toast="toast" />.
export interface Toast { text: string; tone: "info" | "warn" }

export function useToast() {
  const toast = ref<Toast | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function show(text: string, opts: { tone?: Toast["tone"]; ms?: number } = {}) {
    toast.value = { text, tone: opts.tone ?? "info" };
    clearTimeout(timer);
    timer = setTimeout(() => (toast.value = null), opts.ms ?? 4000);
  }
  onBeforeUnmount(() => clearTimeout(timer));
  return { toast, show };
}
