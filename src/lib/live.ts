// A Realtime channel that stays up. supabase-js rejoins a channel after a dropped connection, but one the
// server closes stays closed and nothing says so: this rebuilds it, waiting longer each time it fails.
// `onUp` runs on every successful join, to fetch whatever was pushed while we were not listening; `again` is
// true when the channel had been up before.
import { listen, supabase } from "./supabase";

type Channel = ReturnType<typeof supabase.channel>;

const FIRST_RETRY_MS = 3_000;
const MAX_RETRY_MS = 120_000;
let count = 0;

// Returns the function that closes it for good.
export function live(name: string, setup: (channel: Channel) => Channel, onUp?: (again: boolean) => unknown): () => void {
  let channel: Channel | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let stopped = false;
  let joined = false;

  function connect() {
    if (stopped) return;
    // A name is used once: a channel being removed cannot be joined again until it has gone.
    const ch = setup(supabase.channel(`${name}:${++count}`));
    channel = ch;
    listen(ch, (status) => {
      if (ch !== channel) return; // a replaced or closed channel reporting that it closed
      if (status === "SUBSCRIBED") {
        retries = 0;
        void onUp?.(joined);
        joined = true;
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        channel = null;
        void supabase.removeChannel(ch);
        clearTimeout(retry);
        retry = setTimeout(connect, Math.min(FIRST_RETRY_MS * 2 ** retries++, MAX_RETRY_MS));
      }
    });
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    const ch = channel;
    channel = null;
    if (ch) void supabase.removeChannel(ch);
  };
}
