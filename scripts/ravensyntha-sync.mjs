#!/usr/bin/env node
/**
 * Keeps the RavenSyntha documentation and the generator package in step with the real code:
 *   1. packages/ravensyntha/lib/manifest.mjs  ← src/lib/ravensyntha/manifest.ts   (the validator the generator uses)
 *   2. docs/RAVENSYNTHA_HOOKS.md              ← the HOOKS / EVENTS / CAPABILITIES tables in src/lib/ravensyntha/hooks.ts
 *   3. fails if packages/ravensyntha/types/create.d.ts doesn't cover every hook the app implements.
 * Run: pnpm ravensyntha:sync   (add --check to verify without writing, e.g. in CI)
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
let ts;
try { ts = require("typescript"); } catch { ts = require(process.env.TYPESCRIPT_PATH ?? "/home/claude/.npm-global/lib/node_modules/typescript"); }
const check = process.argv.includes("--check");
const compile = (file) => ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;

const tmp = mkdtempSync(join(tmpdir(), "raven-"));
const manifestJs = compile("src/lib/ravensyntha/manifest.ts");
writeFileSync(join(tmp, "manifest.mjs"), manifestJs);
writeFileSync(join(tmp, "hooks.mjs"), compile("src/lib/ravensyntha/hooks.ts").replace('from "./manifest"', 'from "./manifest.mjs"'));
const hooks = await import(pathToFileURL(join(tmp, "hooks.mjs")).href);
const man = await import(pathToFileURL(join(tmp, "manifest.mjs")).href);

const header = "// GENERATED from src/lib/ravensyntha/manifest.ts by `pnpm ravensyntha:sync` — do not edit by hand.\n";
const out = [];
const write = (path, text) => { if (check) { let cur = ""; try { cur = readFileSync(path, "utf8"); } catch { /* missing */ } if (cur !== text) { console.error(`✗ ${path} is out of date — run: pnpm ravensyntha:sync`); process.exitCode = 1; } } else { writeFileSync(path, text); out.push(path); } };

write("packages/ravensyntha/lib/manifest.mjs", header + manifestJs);

const dts = readFileSync("packages/ravensyntha/types/create.d.ts", "utf8");
const dtsName = (h) => h.split(".")[1];
const missing = Object.keys(hooks.HOOKS).filter((h) => !new RegExp(`\\b${dtsName(h)}\\b`).test(dts));
if (missing.length) { console.error("✗ types/create.d.ts doesn't mention: " + missing.join(", ")); process.exitCode = 1; }

const rows = Object.entries(hooks.HOOKS).map(([name, d]) => `| \`create.${name.replace(/^ui\.notify$/, "notify").replace(/^network\.fetch$/, "network.fetch").replace(/^process\.exec$/, "process.exec")}()\` | \`${d.cap}\` | ${d.summary} |`);
const events = Object.entries(hooks.EVENTS).map(([e, c]) => `| \`${e}\` | \`${c}\` |`);
const md = `# RavenSyntha hook reference

> **Generated** from \`src/lib/ravensyntha/hooks.ts\` by \`pnpm ravensyntha:sync\`. Every hook below exists in the code today; nothing here is aspirational.
> API version ${man.BLACKMUSIC_API_VERSION} · manifest version ${man.MANIFEST_VERSION}

An extension runs in a sandboxed frame with **no** access to BlackMusic's state, DOM, storage, network or Tauri. The only door is the \`create\` object. Each call is checked against the capabilities in your \`manifest.json\`; programs and hosts additionally need the user's approval at install time. A denied call rejects with \`error.code === "denied"\`.

## Hooks

| Call | Needs capability | What it does |
|---|---|---|
${rows.join("\n")}

Also available without a capability: \`create.manifest\`, \`create.ui.onAction\`, \`create.cli.onCommand\`, \`create.lifecycle.onActivate/onDeactivate\`, \`create.events.on\` (subject to the event table below).

## Events (\`create.events.on\`)

| Event | Needs capability |
|---|---|
${events.join("\n")}

## Capabilities

${man.CAPABILITIES.map((c) => `- \`${c}\``).join("\n")}

## Targets (where an extension may appear)

${man.TARGETS.map((t) => `- \`${t}\``).join("\n")}

**Settings is not a target.** It is where extensions are managed; no extension can add anything to it.

## Permissions

- \`permissions.exec\`: bare program names (e.g. \`mytool\`). No paths, no shell syntax. Arguments are passed as a list — never through a shell. Desktop only. The user must tick each program at install.
- \`permissions.network\`: host names. HTTPS only; redirects to other hosts are not followed. The user must tick each host.
- In \`process.exec\` arguments, \`{{track:<id>}}\` becomes that library track's file path — an extension never learns or chooses an arbitrary path.

## Limits

${["UI trees: ≤ 400 nodes, depth ≤ 8, vocabulary: text, heading, button, input, progress, list, row, column", "Private storage: 256 KB per extension", "exec: ≤ 64 arguments, ≤ 4096 chars each, timeout ≤ 10 min, output ≤ 1 MB", "fetch: request body ≤ 256 KB, response ≤ 1 MB", "queue / film strip results ≤ 200 tracks; library search ≤ 500", "≤ 400 hook calls per second before the extension is stopped"].map((l) => `- ${l}`).join("\n")}
`;
write("docs/RAVENSYNTHA_HOOKS.md", md);
console.log(check ? (process.exitCode ? "" : "✓ RavenSyntha docs and generator are in sync.") : "Updated:\n  " + out.join("\n  "));
