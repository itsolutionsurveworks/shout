// Screen tests: builds the app against a fake backend and drives it in headless Edge.
//   npm run test:ui              checks plus screenshots in tests/ui/.out/shots
//   npm run test:ui -- before    same, screenshots in tests/ui/.out/before
// Nothing leaves this machine and the real database is never touched.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { build } from "vite";

process.env.VITE_SUPABASE_URL = "https://mock.local"; // wins over .env
process.env.VITE_SUPABASE_ANON_KEY = "test-key";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const out = "tests/ui/.out";
const shots = `${out}/${process.argv[2] ?? "shots"}`;

rmSync(shots, { recursive: true, force: true });
await build({ logLevel: "error", build: { outDir: `${out}/dist`, emptyOutDir: true } });
const run = spawnSync(process.execPath, ["tests/ui/drive.mjs", `${out}/dist`, shots, version], { stdio: "inherit" });
process.exit(run.status ?? 1);
