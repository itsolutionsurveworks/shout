// The company logo (supabase/org_logo.sql): turning the chosen file into a small clean picture, and saving it.
import { supabase } from "./supabase";

const BUCKET = "org-logos";
const MAX_FILE = 5 * 1024 * 1024;
const WORK = 1600;                  // drawn this large first, so trimming the margins costs no sharpness
const MAX_W = 720, MAX_H = 216;     // what is stored: several times the size it is shown at
const MAX_STORED = 512 * 1024;      // the bucket's own limit
const UNREADABLE = "That image could not be read.";

export const logoUrl = (path: string | null | undefined) =>
  (path ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : "");

// An SVG may give no size of its own, or a tiny one: it is given a large one, so it is drawn sharp.
async function sized(file: File): Promise<Blob> {
  const doc = new DOMParser().parseFromString(await file.text(), "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) throw new Error(UNREADABLE);
  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  let w = parseFloat(svg.getAttribute("width") ?? ""), h = parseFloat(svg.getAttribute("height") ?? "");
  if (box.length === 4 && box[2] > 0 && box[3] > 0) [w, h] = [box[2], box[3]];
  else if (w > 0 && h > 0) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  else [w, h] = [300, 150]; // what a browser assumes
  const k = WORK / Math.max(w, h);
  svg.setAttribute("width", String(Math.round(w * k)));
  svg.setAttribute("height", String(Math.round(h * k)));
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" });
}

async function picture(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error(UNREADABLE);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvas(w: number, h: number) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const ctx = el.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error(UNREADABLE);
  ctx.imageSmoothingQuality = "high";
  return { el, ctx };
}

// The part of the picture that is not fully see-through, so empty margins don't make the logo small.
function inked(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const { data } = ctx.getImageData(0, 0, w, h);
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] <= 8) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

const encode = (el: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((done) => el.toBlob(done, "image/webp", quality));

// SVG, PNG, JPG or WebP in; a trimmed WebP out. Only this is ever uploaded, never the file itself.
export async function toLogoImage(file: File): Promise<Blob> {
  const svg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  if (!svg && !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose an SVG or PNG image (JPG and WebP work too).");
  if (file.size > MAX_FILE) throw new Error("That file is over 5 MB.");
  const img = await picture(svg ? await sized(file) : file);
  const fit = Math.min(1, WORK / Math.max(img.naturalWidth, img.naturalHeight));
  const drawn = canvas(Math.max(1, Math.round(img.naturalWidth * fit)), Math.max(1, Math.round(img.naturalHeight * fit)));
  drawn.ctx.drawImage(img, 0, 0, drawn.el.width, drawn.el.height);
  const box = inked(drawn.ctx, drawn.el.width, drawn.el.height);
  if (!box) throw new Error("That image is empty.");
  const k = Math.min(1, MAX_W / box.w, MAX_H / box.h);
  const out = canvas(Math.max(1, Math.round(box.w * k)), Math.max(1, Math.round(box.h * k)));
  out.ctx.drawImage(drawn.el, box.x, box.y, box.w, box.h, 0, 0, out.el.width, out.el.height);
  for (const quality of [0.95, 0.8]) {
    const blob = await encode(out.el, quality);
    if (blob && blob.size <= MAX_STORED) return blob;
  }
  throw new Error("That image is too detailed. Try a simpler version of the logo.");
}

const explain = (error: { code?: string; message: string }) =>
  error.code === "PGRST202" || /bucket not found/i.test(error.message) ? "Run supabase/org_logo.sql to set this up." : error.message;

// Saves one logo (null removes it) and returns its path. A new file each time, so it can be cached for good;
// the one it replaces is deleted afterwards.
export async function saveLogo(orgId: string, dark: boolean, image: Blob | null, old: string | null | undefined): Promise<string | null> {
  let path: string | null = null;
  if (image) {
    path = `${orgId}/${dark ? "dark" : "light"}-${Date.now()}.webp`;
    const up = await supabase.storage.from(BUCKET).upload(path, image, { contentType: "image/webp", cacheControl: "31536000" });
    if (up.error) throw new Error(explain(up.error));
  }
  const { error } = await supabase.rpc("set_org_logo", { p_org: orgId, p_dark: dark, p_path: path });
  if (error) {
    if (path) await supabase.storage.from(BUCKET).remove([path]);
    throw new Error(explain(error));
  }
  if (old) await supabase.storage.from(BUCKET).remove([old]);
  return path;
}
