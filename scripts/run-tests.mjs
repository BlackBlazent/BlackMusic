#!/usr/bin/env node
/**
 * pnpm test:3.1 — runs the 3.1.0 logic tests (plain Node, no browser, no network). TypeScript sources are transpiled to a temp folder
 * first, so the tests exercise the REAL modules the app ships, not copies. Browser-level checks (sandbox isolation, extension lifecycle)
 * are in tests/browser/ and need Playwright; see tests/README.md.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { join, basename } from "node:path";

const require = createRequire(import.meta.url);
let ts;
try { ts = require("typescript"); } catch { ts = require(process.env.TYPESCRIPT_PATH ?? "/home/claude/.npm-global/lib/node_modules/typescript"); }

const SOURCES = [
  "src/lib/audio/playbackRecovery.ts", "src/lib/online/onlinePlaylists.ts", "src/lib/auth/offlineSession.ts", "src/lib/appearance/appearance.ts",
  "src/lib/services/sourceResolution.ts", "src/lib/terminal/cli.ts", "src/lib/ravensyntha/manifest.ts", "src/lib/ravensyntha/zip.ts",
  "src/lib/ravensyntha/svg.ts", "src/lib/ravensyntha/hooks.ts", "src/lib/library/pathUtils.ts", "src/lib/services/rateLimiter.ts", "src/lib/windowStack.ts", "src/lib/services/ytdlpEntries.ts",
];
const out = ".build";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of SOURCES) {
  let js = ts.transpileModule(readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
  js = js.replace(/from "\.\/([\w-]+)"/g, 'from "./$1.mjs"');
  writeFileSync(join(out, basename(f).replace(/\.ts$/, ".mjs")), js);
}
writeFileSync(join(out, "package.json"), '{"type":"module"}\n');

let failed = 0;
for (const t of readdirSync("tests").filter((n) => /\.test\.(mjs|cjs)$/.test(n)).sort()) {
  const r = spawnSync(process.execPath, [join("tests", t)], { encoding: "utf8" });
  const ok = r.status === 0;
  console.log(`${ok ? "✓" : "✗"} ${t}${ok ? "  — " + (r.stdout.trim().split("\n").pop() ?? "") : ""}`);
  if (!ok) { failed++; console.log((r.stderr || r.stdout).split("\n").slice(0, 12).join("\n")); }
}
rmSync(out, { recursive: true, force: true });
console.log(failed ? `\n${failed} test file(s) FAILED` : "\nAll 3.1.0 logic tests passed.");
process.exit(failed ? 1 : 0);
