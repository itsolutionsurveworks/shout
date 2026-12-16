// Memorable generated passwords: 3 words + 4 digits, e.g. "maple-tiger-river-4821".
// About 31 bits: easy to say and type, and each account is also
// protected by Supabase's sign-in rate limits. Randomness comes from crypto, with no modulo bias.
const WORDS = `apple basil birch bison cedar cloud coral dune eagle ember fern finch flame frost garden glow harbor hazel heron ivory jade juniper kite lake lark lemon lilac maple marble meadow mint moon oak olive orchid otter palm pearl pine plum pebble quartz rain raven river rose sage salmon sand shell silver sky sparrow spruce stone storm sun tiger tulip valley violet wave willow wind amber aster bloom brook canyon comet crane delta falcon glade`.split(" ");

export function randomBelow(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

const word = () => WORDS[randomBelow(WORDS.length)];

// An invite code: 8 characters with no look-alikes (no 0/O, 1/I/L), shown to people as XXXX-XXXX.
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const makeCode = () => Array.from({ length: 8 }, () => CODE_CHARS[randomBelow(CODE_CHARS.length)]).join("");

export function makePassword(): string {
  return `${word()}-${word()}-${word()}-${String(randomBelow(10000)).padStart(4, "0")}`;
}
