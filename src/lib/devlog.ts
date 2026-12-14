// The developer panel's activity log: the last requests, warnings and errors of this window, in
// memory only. It is never stored or sent. Requests are recorded by lib/backoff.ts (path, status,
// time and size; no query text, bodies or headers); console messages by captureConsole().
import { shallowRef } from "vue";

export type LogKind = "request" | "info" | "warn" | "error";
export interface LogLine {
  id: number;
  at: Date;
  kind: LogKind;
  text: string;
  method?: string;
  status?: number; // 0: nothing came back
  ms?: number;
  bytes?: number;
}

const LIMIT = 200;
export const devLog = shallowRef<LogLine[]>([]);
export const isFailure = (l: LogLine) =>
  l.kind === "error" || (l.kind === "request" && (l.status === 0 || (l.status ?? 0) >= 400));

let next = 0;
let waiting: LogLine[] = [];

// Lines are added a moment later: a warning raised while the screen is being drawn must not change
// what is being drawn.
export function logLine(line: Omit<LogLine, "id" | "at">, at = new Date()) {
  if (!waiting.length) {
    queueMicrotask(() => {
      devLog.value = [...devLog.value, ...waiting].slice(-LIMIT);
      waiting = [];
    });
  }
  waiting.push({ id: ++next, at, ...line });
}

export function clearDevLog() {
  devLog.value = [];
}

// Text and error messages only. Other objects are not written out, as they can hold people's data,
// and anything after "?" in an address is dropped.
function describe(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a && typeof a === "object") return "message" in a ? String(a.message) : "[details in the console]";
      return String(a);
    })
    .join(" ")
    .replace(/(https?:\/\/[^\s?]+)\?\S*/g, "$1")
    .slice(0, 300);
}

/** Copies console messages and uncaught errors into the log. Call once, at startup. */
export function captureConsole() {
  for (const kind of ["info", "warn", "error"] as const) {
    const original = console[kind].bind(console);
    console[kind] = (...args: unknown[]) => {
      original(...args);
      logLine({ kind, text: describe(args) });
    };
  }
  window.addEventListener("error", (e) => logLine({ kind: "error", text: describe([e.message]) }));
  window.addEventListener("unhandledrejection", (e) => logLine({ kind: "error", text: describe([e.reason]) }));
}
