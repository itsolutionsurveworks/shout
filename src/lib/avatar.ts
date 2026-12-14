// Initials and color for people and groups that have no photo.

// All dark enough for white text.
const COLORS = ["#1d4ed8", "#6d28d9", "#be185d", "#b45309", "#0e7490", "#4338ca", "#a21caf", "#047857"];

/** "Ana Cruz" -> "AC", "Ben" -> "B". Empty when there is no name. */
export function initials(name?: string | null) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const first = (w: string) => Array.from(w)[0].toUpperCase();
  return first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : "");
}

/** The same id always gets the same color, on every screen and computer. */
export function avatarColor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}
