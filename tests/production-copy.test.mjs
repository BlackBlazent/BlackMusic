// §19.16: the production-copy helper must never touch the source, never overwrite foreign folders, and never copy credentials.
import assert from "node:assert/strict";
import { shouldExclude, validateDestination, MARKER } from "../scripts/prepare-production-build.mjs";

for (const p of [".env", ".env.local", "src-tauri/release.p12", "keys/signing.key", "android/app/release.keystore", "node_modules/x/index.js",
  "src-tauri/target/release/app.exe", ".git/config", "dist/index.html", "build.log", "backup.zip", "src-tauri/binaries/yt-dlp.exe",
  "src-tauri/resources/models/ggml-tiny.bin", "src-tauri/gen/android/app/build/outputs/a.apk", ".npmrc", "keystore.properties"]) {
  assert.ok(shouldExclude(p), `${p} must be excluded`);
}
for (const p of ["package.json", "pnpm-lock.yaml", "src-tauri/Cargo.lock", ".env.example", "src/main.tsx", "src-tauri/resources/models/README.txt",
  "src-tauri/tauri.conf.json", "scripts/fetch-sidecars.mjs", "src/lib/targets.ts"]) {
  assert.ok(!shouldExclude(p), `${p} must be copied`);
}

const none = { exists: () => false };
const src = "/work/BlackMusic";
assert.equal(validateDestination(src, "/Project/BlackMusic", none), null);
assert.match(validateDestination(src, src, none), /source repository itself/);
assert.match(validateDestination(src, `${src}/out`, none), /inside the source/);
assert.match(validateDestination(src, "/work", none), /ancestor/);
assert.match(validateDestination(src, "/", none), /root/);
assert.match(validateDestination(src, "/My Projects/BlackMusic", none), /spaces/);
assert.match(validateDestination(src, "/Project/BLACKM~1", none), /short name/);
assert.match(validateDestination(src, "/Project/BM", { exists: () => true, readMarker: () => null }), /not a BlackMusic production copy/);
assert.equal(validateDestination(src, "/Project/BM", { exists: () => true, readMarker: () => ({ source: src }) }), null);
assert.ok(MARKER.endsWith(".json"));
console.log("✓ production-copy.test.mjs — ignore policy and destination safety");
