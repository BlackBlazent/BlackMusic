// Part XXI (21.4/21.5/21.7): the default build must not bundle speech-model weights; bundling is opt-in; model code is preserved.
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";

const read = (p) => readFileSync(p, "utf8");
const win = JSON.parse(read("src-tauri/tauri.windows.conf.json"));
const winRes = Object.keys(win.bundle.resources);
assert.ok(winRes.every((r) => !r.includes("*") || !r.startsWith("resources/models")), "Windows default config must not glob the models folder");
assert.ok(!winRes.some((r) => /ggml-.*\.bin/.test(r)), "Windows default config must not name a model file");
for (const f of ["linux", "macos"]) {
  const c = JSON.parse(read(`src-tauri/tauri.${f}.conf.json`));
  assert.ok(c.bundle.resources.every((r) => !r.includes("*") && !/ggml-.*\.bin/.test(r)), `${f}: default config must bundle no model`);
}
assert.ok(existsSync("src-tauri/resources/models/README.txt"), "the models folder must always exist (README keeps the resource list valid)");

const fetchSidecars = read("scripts/fetch-sidecars.mjs");
assert.match(fetchSidecars, /--with-model/, "model fetch must be opt-in");
assert.match(fetchSidecars, /if \(!modelId\)/, "no model id => nothing downloaded");
assert.ok(existsSync("scripts/bundle-model.mjs"), "optional model-bundled build script");
assert.match(read("package.json"), /tauri:build:bundled-model/);

const wf = read(".github/workflows/release.yml");
assert.match(wf, /vars\.BUNDLE_WHISPER_MODEL != ''/, "CI bundles a model only when explicitly configured");

// Model discovery/management code is preserved (21.3) and extended (21.2).
const rs = read("src-tauri/src/tools.rs");
for (const needle of ["fn whisper_list_models", "fn bundled_model", "fn model_path", "fn whisper_download_model", "fn whisper_delete_model", "fn whisper_cancel_download", "model_in_use", "\"tiny\""]) {
  assert.ok(rs.includes(needle), `tools.rs must keep ${needle}`);
}
console.log("✓ model-packaging.test.mjs — lightweight default, opt-in bundling, discovery preserved");
