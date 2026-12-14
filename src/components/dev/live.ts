// Things that are not reactive on their own (the live-update socket, the back-off pause, the read
// count), re-read from memory once a second while the panel is on screen. Nothing is asked of the server.
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, shallowRef } from "vue";
import { supabase } from "../../lib/supabase";
import { pauseLeftMs } from "../../lib/backoff";
import { GET_BUDGET_PER_HOUR, readsThisHour } from "../../lib/netstats";

export interface Live {
  socket: string;
  channels: { topic: string; state: string }[];
  pauseSeconds: number;
  readsLeft: number;
}

function read(): Live {
  return {
    socket: String(supabase.realtime.connectionState()),
    channels: supabase.getChannels()
      .map((c) => ({ topic: c.topic.replace(/^realtime:/, ""), state: String(c.state) }))
      .sort((a, b) => a.topic.localeCompare(b.topic)),
    pauseSeconds: Math.ceil(pauseLeftMs() / 1000),
    readsLeft: GET_BUDGET_PER_HOUR - readsThisHour(),
  };
}

export function useLive() {
  const live = shallowRef<Live>(read());
  let timer: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    live.value = read();
    timer ??= setInterval(() => (live.value = read()), 1000);
  };
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  onMounted(start);
  onActivated(start);
  onDeactivated(stop);
  onBeforeUnmount(stop);
  return live;
}
