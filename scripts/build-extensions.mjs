#!/usr/bin/env node
/**
 * Packs every extension under extensions/<name>/ into public/extensions/<id>-<version>.raven and writes public/extensions/index.json,
 * which Settings → Extensions lists as "Official extensions". Packages are NOT installed automatically — the user chooses to install,
 * reviews the permissions, and approves them. Run: pnpm build:extensions
 */
import { readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { packDirectory } from "../packages/ravensyntha/lib/pack.mjs";

const src = "extensions", out = "public/extensions";
if (!existsSync(src)) process.exit(0);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const index = [];
for (const name of readdirSync(src).sort()) {
  const dir = join(src, name);
  if (!existsSync(join(dir, "manifest.json"))) continue;
  const r = packDirectory(dir, out);
  index.push({ id: r.manifest.id, name: r.manifest.name, version: r.manifest.version, description: r.manifest.description, platforms: r.manifest.platforms, file: r.file.split(/[\\/]/).pop(), sha256: r.sha256 });
  console.log(`✓ ${r.manifest.name} ${r.manifest.version} → ${r.file}`);
  for (const w of r.warnings) console.log("  note: " + w);
}
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2) + "\n");
