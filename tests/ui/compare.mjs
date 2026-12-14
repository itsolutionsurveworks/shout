// Puts screenshots side by side for review:  node tests/ui/compare.mjs <out.png> <name> [<name>...]
// Each row is one screen: tests/ui/.out/before/<name>.png next to tests/ui/.out/shots/<name>.png.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EDGE } from "./edge.mjs";

const [target, ...names] = process.argv.slice(2);
const size = (file) => { const b = readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
let width = 0, height = 16;
const rows = names.map((name) => {
  const files = ["before", "shots"].map((d) => resolve("tests/ui/.out", d, `${name}.png`));
  const present = files.filter(existsSync);
  width = Math.max(width, present.reduce((w, f) => w + size(f)[0], 0) + 48);
  height += Math.max(...present.map((f) => size(f)[1])) + 40;
  const cell = (f, label) => existsSync(f) ? `<figure><figcaption>${label}: ${name}</figcaption><img src="${pathToFileURL(f)}"></figure>` : "";
  return `<div>${cell(files[0], "Before")}${cell(files[1], "After")}</div>`;
});
const work = mkdtempSync(join(tmpdir(), "oas-compare-"));
writeFileSync(join(work, "page.html"), `<!doctype html><style>
  body{margin:16px;background:#cbd5e1;font:12px system-ui}
  div{display:flex;gap:16px;align-items:flex-start;margin-bottom:16px}
  figure{margin:0}figcaption{height:24px;font-weight:700}img{display:block;box-shadow:0 1px 6px #0004}
</style>${rows.join("")}`);
spawnSync(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(work, "profile")}`,
  `--screenshot=${resolve(target)}`, `--window-size=${width},${height}`, `${pathToFileURL(join(work, "page.html"))}`], { stdio: "ignore" });
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(existsSync(target) ? `wrote ${target}` : "no image written");
