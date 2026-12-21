#!/usr/bin/env node
/**
 * §19.1 — export RavenSyntha as a standalone repository folder, ready to `git init` and push.
 *
 *   node scripts/export-ravensyntha-repo.mjs <destination-folder>
 *
 * Produces a self-contained project: the generator/CLI/packer (`packages/ravensyntha`), the contract source of truth
 * (`contract/manifest.ts`, `contract/hooks.ts` — the files BlackMusic compiles into its host), typings, documentation,
 * the demo fixture, a smoke test that runs with nothing but Node, a CI workflow, and SPLIT.md explaining how BlackMusic
 * then consumes a versioned RavenSyntha release instead of this in-repo copy. The BlackMusic repository is only read.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = process.argv[2] ? resolve(process.argv[2]) : null;
if (!dest) { console.error("Usage: node scripts/export-ravensyntha-repo.mjs <destination-folder>"); process.exit(1); }
if (dest === root || dest.startsWith(root + "/") || dest.startsWith(root + "\\")) { console.error("Destination must be outside the BlackMusic repository."); process.exit(1); }
if (existsSync(dest) && readdirSync(dest).length) { console.error(`"${dest}" already exists and isn't empty.`); process.exit(1); }

const at = (p) => join(root, p);
const out = (p) => join(dest, p);
mkdirSync(dest, { recursive: true });

// 1. the package (generator + packer + generated validator copy + typings)
cpSync(at("packages/ravensyntha"), out("."), { recursive: true, filter: (s) => !/node_modules/.test(s) });
// 2. the contract source of truth (host-side; TypeScript)
mkdirSync(out("contract"), { recursive: true });
for (const f of ["manifest.ts", "hooks.ts"]) cpSync(at(`src/lib/ravensyntha/${f}`), out(`contract/${f}`));
// 3. docs + compatibility record
mkdirSync(out("docs"), { recursive: true });
for (const f of ["RAVENSYNTHA.md", "RAVENSYNTHA_HOOKS.md", "RAVENSYNTHA_COMPATIBILITY.md"]) if (existsSync(at(`docs/${f}`))) cpSync(at(`docs/${f}`), out(`docs/${f}`));
// 4. fixture used by the smoke test
cpSync(at("tests/fixtures/demo-ext"), out("tests/fixtures/demo-ext"), { recursive: true });

const pkg = JSON.parse(readFileSync(out("package.json"), "utf8"));
pkg.scripts = { test: "node tests/smoke.test.mjs" };
pkg.repository = { type: "git", url: "git+https://github.com/BlackBlazent/RavenSyntha.git" };
writeFileSync(out("package.json"), JSON.stringify(pkg, null, 2) + "\n");

writeFileSync(out("tests/smoke.test.mjs"), `// Standalone smoke test — Node only. Validates the fixture, packs it twice (must be reproducible) and checks the new §19.8 fields.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { validateManifest } from "../lib/manifest.mjs";
import { packDirectory } from "../lib/pack.mjs";

const base = JSON.parse(readFileSync("tests/fixtures/demo-ext/manifest.json", "utf8"));
assert.ok(validateManifest(base).ok, "fixture manifest is valid");
mkdirSync(".out", { recursive: true });
const a = packDirectory("tests/fixtures/demo-ext", ".out"), b = packDirectory("tests/fixtures/demo-ext", ".out");
assert.equal(a.sha256, b.sha256, "reproducible package");
assert.ok(validateManifest({ ...base, os: ["windows"], platforms: ["desktop"], api: { min: 1 }, docs: "README.md" }).ok);
assert.equal(validateManifest({ ...base, api: { min: 99 } }).ok, false);
assert.equal(validateManifest({ ...base, platforms: ["mobile"], os: ["windows"] }).ok, false);
console.log("✓ RavenSyntha smoke test passed");
`);
writeFileSync(out(".gitignore"), "node_modules\n.out\n*.raven\n");
mkdirSync(out(".github/workflows"), { recursive: true });
writeFileSync(out(".github/workflows/ci.yml"), `name: CI
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: lts/* }
      - run: npm test
`);
writeFileSync(out("README.md"), `# RavenSyntha

Extension SDK, generator and packer for **BlackMusic** (\`.raven\` packages). Zero runtime dependencies (Node ≥ 18).

\`\`\`
npx ravensyntha create "My Extension"     # or: npx ravensyntha ui
npx ravensyntha validate
npx ravensyntha pack
\`\`\`

- \`bin/\`, \`lib/\` — the CLI, the local browser generator form, the packer and the validator copy.
- \`contract/\` — the manifest + hook contract (TypeScript) that BlackMusic compiles into its host. **Source of truth**; \`lib/manifest.mjs\` is generated from \`contract/manifest.ts\` by BlackMusic's sync step.
- \`docs/\` — architecture, hook reference (generated from the code), and the BlackMusic ↔ RavenSyntha compatibility record.
- \`SPLIT.md\` — how BlackMusic consumes a release of this project.
`);
writeFileSync(out("SPLIT.md"), `# Splitting RavenSyntha out of BlackMusic

1. \`git init\` this folder, commit, push to its own repository, tag \`v${pkg.version}\`.
2. In BlackMusic, replace the in-repo \`packages/ravensyntha\` with a **pinned** release (npm dependency, git submodule or vendored release archive) and keep recording the pair in \`docs/RAVENSYNTHA_COMPATIBILITY.md\`.
3. Keep BlackMusic's host files (\`src/lib/ravensyntha/*\`) and this repo's \`contract/*\` identical for each release: change the contract here, bump \`RAVENSYNTHA_API_VERSION\` when behaviour changes, re-sync BlackMusic (\`pnpm ravensyntha:sync\`), run both test suites.
4. Production packaging keeps shipping ONE BlackMusic package: the build copies the pinned release into the app; end users never install RavenSyntha separately. Dev-only files (tests, caches, \`.git\`) stay out of the production copy.
`);
console.log(`[export-ravensyntha] wrote ${dest}\n  next: cd "${dest}" && npm test && git init`);
