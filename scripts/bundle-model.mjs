#!/usr/bin/env node
/**
 * 3.1.0 (Part XXI 21.5) — OPTIONAL model-bundled build.
 *
 *   node scripts/bundle-model.mjs [modelId]      default: tiny
 *
 * Validates src-tauri/resources/models/ggml-<id>.bin (exists, large enough, whisper.cpp magic number), then writes
 * src-tauri/tauri.bundled-model.conf.json — a Tauri config overlay that adds ONLY that file to the bundle.
 * Pass it to the build explicitly:   tauri build --config src-tauri/tauri.bundled-model.conf.json
 * Without that flag the default (lightweight) configs apply and no model is embedded, whatever files sit in the folder.
 *
 * Prints which model assets were included and their size, so the release record can compare artifact sizes (21.4/21.7).
 */
import { existsSync, openSync, readSync, closeSync, statSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const overlay = join(root, "src-tauri", "tauri.bundled-model.conf.json");
const args = process.argv.slice(2);

if (args.includes("--clean")) { rmSync(overlay, { force: true }); console.log("[bundle-model] overlay removed — default lightweight build."); process.exit(0); }

const id = args.find((a) => !a.startsWith("--")) || "tiny";
if (!/^[a-z0-9.\-]+$/.test(id)) { console.error(`[bundle-model] invalid model id "${id}"`); process.exit(1); }
const rel = `resources/models/ggml-${id}.bin`;
const file = join(root, "src-tauri", rel);

if (!existsSync(file)) { console.error(`[bundle-model] ${rel} not found. Run: node scripts/fetch-sidecars.mjs --with-model=${id}`); process.exit(1); }
const size = statSync(file).size;
const fd = openSync(file, "r"); const magic = Buffer.alloc(4); readSync(fd, magic, 0, 4, 0); closeSync(fd);
const m = magic.toString("latin1");
if (size < 1_000_000 || !["lmgg", "ggml", "ggjt", "GGUF"].includes(m)) {
  console.error(`[bundle-model] ${rel} is not a valid whisper.cpp model (size ${size} bytes, magic "${m}"). Not bundling it.`);
  process.exit(1);
}

// Windows config uses a source->target map (merged key by key); Linux/macOS use a list (replaced whole), so list the README too.
const win = process.platform === "win32" || process.env.TAURI_TARGET?.includes("windows");
const resources = win
  ? { [rel]: "models/" }
  : ["resources/models/README.txt", rel];
writeFileSync(overlay, JSON.stringify({ bundle: { resources } }, null, 2) + "\n");
console.log(`[bundle-model] included: ${rel} (${(size / 1048576).toFixed(1)} MB)`);
console.log(`[bundle-model] wrote ${overlay}`);
console.log("[bundle-model] build with:  tauri build --config src-tauri/tauri.bundled-model.conf.json");
