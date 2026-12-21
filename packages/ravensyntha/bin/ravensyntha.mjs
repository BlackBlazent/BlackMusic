#!/usr/bin/env node
// ravensyntha — extension generator & packer for BlackMusic. Zero dependencies (Node ≥ 18).
//   ravensyntha create <name> [--id raven.my-ext] [--author "You"] [--template ui|cli|ui+cli] [--dir .]
//                            [--platforms desktop,mobile] [--os windows,linux,...] [--arch x64,arm64,...]
//                            [--github https://github.com/you/repo] [--docs URL|README.md] [--api-min 1] [--api-max N]
//   ravensyntha ui [--port 4177]            a form in your browser that creates the project for you
//   ravensyntha validate [dir]              the same checks BlackMusic runs at install time
//   ravensyntha pack [dir] [--out dir]      → <id>-<version>.raven (+ SHA-256)
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, copyFileSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { validateManifest, CAPABILITIES, TARGETS } from "../lib/manifest.mjs";
import { packDirectory, buildPackage } from "../lib/pack.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, "..");
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name, def) => { const i = args.indexOf("--" + name); return i !== -1 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def; };
const positional = args.slice(1).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && all[i - 1].startsWith("--")));

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "my-extension";
const die = (m) => { console.error("\n" + m + "\n"); process.exit(1); };

export function scaffold({ name, id, author = "Your Name", description, template = "ui+cli", targets = ["playground"], capabilities, execProgram, host, platforms, os, arch, github, docs, apiMin, apiMax }, outDir) {
  const folder = slug(name);
  const dir = resolve(outDir, folder);
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`"${dir}" already exists and isn't empty.`);
  const ui = template.includes("ui"), cli = template.includes("cli");
  const caps = capabilities ?? ["playback.read", ...(ui ? ["ui.container", "events.app"] : []), "storage"];
  const permissions = {};
  if (execProgram) { permissions.exec = [execProgram]; if (!caps.includes("process.exec")) caps.push("process.exec"); }
  if (host) { permissions.network = [host]; if (!caps.includes("network.http")) caps.push("network.http"); }
  const manifest = {
    manifestVersion: 1, id: id ?? `raven.${folder}`, name, version: "1.0.0", description: description ?? `${name} — a BlackMusic extension.`, author,
    license: "MIT", icon: "icon.svg", stack: ["javascript"], entryModes: [ui && "ui", cli && "cli"].filter(Boolean), targets,
    capabilities: caps, permissions, platforms: platforms?.length ? platforms : execProgram ? ["desktop"] : ["desktop", "mobile"], main: "index.js",
    ...(os?.length ? { os } : {}), ...(arch?.length ? { arch } : {}), ...(github ? { github } : {}),
    ...(cli ? { cli: { commands: [{ name: folder.replace(/-/g, ""), usage: `${folder.replace(/-/g, "")} [name]`, summary: `Say hello from ${name}.`, examples: [`${folder.replace(/-/g, "")} world`] }] } } : {}),
    engines: { blackmusic: ">=3.1.0" },
    docs: docs || "README.md", api: { min: Number(apiMin) || 1, ...(Number(apiMax) ? { max: Number(apiMax) } : {}) },
  };
  const v = validateManifest(manifest);
  if (!v.ok) throw new Error("The generated manifest is invalid:\n  - " + v.errors.join("\n  - "));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const cliName = folder.replace(/-/g, "");
  writeFileSync(join(dir, "index.js"), `// ${name} — runs inside BlackMusic's sandbox. Only the global \`create\` API exists here (see types/create.d.ts).
create.lifecycle.onActivate(async () => {
${ui ? `  const state = await create.playback.getState();
  await create.ui.setContainer({ type: "column", children: [
    { type: "heading", text: ${JSON.stringify(name)} },
    { type: "text", text: state.track ? "Now playing: " + state.track.title : "Nothing is playing.", tone: "muted" },
    { type: "button", id: "hello", label: "Say hello" },
  ] });
  create.ui.onAction("hello", () => create.notify(${JSON.stringify(name)}, "Hello from your extension!"));
  await create.events.on("playback:track", (t) => create.ui.setContainer({ type: "column", children: [
    { type: "heading", text: ${JSON.stringify(name)} }, { type: "text", text: t ? "Now playing: " + t.title : "Nothing is playing.", tone: "muted" },
    { type: "button", id: "hello", label: "Say hello" } ] }));
` : "  // nothing to draw — this extension only adds terminal commands\n"}});
${cli ? `
create.cli.onCommand(${JSON.stringify(cliName)}, (argv) => ["Hello " + (argv[0] ?? "world") + " from ${name}!"]);
` : ""}`);
  writeFileSync(join(dir, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="#8C92A6" stroke-width="1.8"/><path d="M8 15l4-7 4 7" fill="none" stroke="#FF3B6B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`);
  writeFileSync(join(dir, ".ravensynthaignore"), "# files left out of the package\nsrc/\ntypes/\n*.md\ntest/\n.vscode/\nnode_modules/\n");
  mkdirSync(join(dir, "types"), { recursive: true });
  copyFileSync(join(pkgRoot, "types", "create.d.ts"), join(dir, "types", "create.d.ts"));
  writeFileSync(join(dir, "README.md"), `# ${name}\n\nA BlackMusic extension.\n\n\`\`\`\nnpx ravensyntha validate\nnpx ravensyntha pack      # → ${manifest.id}-${manifest.version}.raven\n\`\`\`\n\nInstall it in BlackMusic: Playground → Extensions → **+** → Upload extension package.\nEdit \`manifest.json\` to declare what you use; BlackMusic shows these to the user and only allows what they approve.\n`);
  return { dir, manifest, warnings: v.warnings };
}

function runValidate(dir) {
  try { const b = buildPackage(resolve(dir)); console.log(`✓ ${b.manifest.name} ${b.manifest.version} is valid (${b.fileCount} files, ${(b.totalBytes / 1024).toFixed(1)} KB).`); for (const w of b.warnings) console.log("  note: " + w); return true; }
  catch (e) { console.error("✗ " + e.message); return false; }
}

const PAGE = (caps, targets) => `<!doctype html><meta charset="utf-8"><title>RavenSyntha generator</title>
<style>body{font:15px system-ui;max-width:720px;margin:2rem auto;padding:0 1rem;background:#121214;color:#eee}label{display:block;margin:.7rem 0 .2rem;font-weight:600}input,select,textarea{width:100%;padding:.5rem;border-radius:6px;border:1px solid #444;background:#1c1c20;color:#eee;box-sizing:border-box}fieldset{border:1px solid #444;border-radius:8px;margin-top:1rem}fieldset label{display:flex;gap:.5rem;font-weight:400;margin:.25rem 0}fieldset input{width:auto}button{margin-top:1.2rem;padding:.7rem 1.2rem;border:0;border-radius:8px;background:#ff3b6b;color:#fff;font-weight:700;cursor:pointer}pre{background:#1c1c20;padding:1rem;border-radius:8px;white-space:pre-wrap}.err{color:#ff8a8a}</style>
<h1>RavenSyntha extension generator</h1><p>Creates a ready-to-edit project in <code>${process.cwd().replace(/</g, "")}</code>.</p>
<form id="f"><label>Name<input name="name" required maxlength="60" value="My Extension"></label>
<label>Id (optional)<input name="id" placeholder="raven.my-extension"></label><label>Author<input name="author" required value="Your Name"></label>
<label>Short description<input name="description" maxlength="160"></label>
<label>Template<select name="template"><option>ui+cli</option><option>ui</option><option>cli</option></select></label>
<fieldset><legend>Where it appears</legend>${targets.map((t) => `<label><input type="checkbox" name="targets" value="${t}" ${t === "playground" ? "checked" : ""}> ${t}</label>`).join("")}</fieldset>
<fieldset><legend>Capabilities it will use</legend>${caps.map((c) => `<label><input type="checkbox" name="capabilities" value="${c}" ${["playback.read", "ui.container", "events.app", "storage"].includes(c) ? "checked" : ""}> ${c}</label>`).join("")}</fieldset>
<label>Program it needs to run (optional, desktop only)<input name="execProgram" placeholder="mytool"></label><label>Internet host it needs (optional)<input name="host" placeholder="api.example.com"></label>
<fieldset><legend>Supported devices</legend>${["desktop", "mobile"].map((p) => `<label><input type="checkbox" name="platforms" value="${p}" checked> ${p}</label>`).join(" ")}</fieldset>
<fieldset><legend>Operating systems (optional — leave all unticked for no restriction)</legend>${["windows", "macos", "linux", "android", "ios"].map((o) => `<label><input type="checkbox" name="os" value="${o}"> ${o}</label>`).join(" ")}</fieldset>
<fieldset><legend>CPU architectures (optional)</legend>${["x64", "arm64", "x86", "arm"].map((a) => `<label><input type="checkbox" name="arch" value="${a}"> ${a}</label>`).join(" ")}</fieldset>
<label>GitHub repository (optional)<input name="github" placeholder="https://github.com/you/your-extension"></label>
<label>Documentation (https URL, or README.md bundled in the package)<input name="docs" placeholder="README.md"></label>
<label>Minimum RavenSyntha API version<input name="apiMin" type="number" min="1" value="1"></label><label>Maximum RavenSyntha API version (optional)<input name="apiMax" type="number" min="1"></label>
<button>Create project</button></form><pre id="out"></pre>
<script>f.onsubmit=async e=>{e.preventDefault();const d=new FormData(f);const body={name:d.get("name"),id:d.get("id")||undefined,author:d.get("author"),description:d.get("description")||undefined,template:d.get("template"),targets:d.getAll("targets"),capabilities:d.getAll("capabilities"),execProgram:d.get("execProgram")||undefined,host:d.get("host")||undefined,platforms:d.getAll("platforms"),os:d.getAll("os"),arch:d.getAll("arch"),github:d.get("github")||undefined,docs:d.get("docs")||undefined,apiMin:d.get("apiMin")||undefined,apiMax:d.get("apiMax")||undefined};
const r=await fetch("/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const j=await r.json();out.className=r.ok?"":"err";out.textContent=r.ok?"Created "+j.dir+"\\n\\nNext:\\n  cd \\""+j.dir+"\\"\\n  npx ravensyntha validate\\n  npx ravensyntha pack":j.error};</script>`;

if (cmd === "create") {
  const name = positional[0];
  if (!name) die("Usage: ravensyntha create <name> [--id raven.my-ext] [--author \"You\"] [--template ui|cli|ui+cli]");
  try {
    const csv = (n) => (flag(n) ? flag(n).split(",").map((x) => x.trim()).filter(Boolean) : undefined);
    const r = scaffold({ name, id: flag("id"), author: flag("author", "Your Name"), template: flag("template", "ui+cli"), platforms: csv("platforms"), os: csv("os"), arch: csv("arch"), github: flag("github"), docs: flag("docs"), apiMin: flag("api-min"), apiMax: flag("api-max") }, flag("dir", "."));
    console.log(`\n✓ Created ${r.dir}\n\n  cd "${basename(r.dir)}"\n  npx ravensyntha validate\n  npx ravensyntha pack\n`);
  } catch (e) { die(e.message); }
} else if (cmd === "validate") {
  process.exit(runValidate(positional[0] ?? ".") ? 0 : 1);
} else if (cmd === "pack") {
  try { const r = packDirectory(resolve(positional[0] ?? "."), resolve(flag("out", "."))); console.log(`\n✓ ${r.file}\n  ${r.fileCount} files · ${(r.bytes.length / 1024).toFixed(1)} KB · sha256 ${r.sha256}\n`); for (const w of r.warnings) console.log("  note: " + w); }
  catch (e) { die(e.message); }
} else if (cmd === "ui") {
  const port = Number(flag("port", "4177"));
  const server = createServer((req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(PAGE(CAPABILITIES, TARGETS)); }
    if (req.method === "POST" && req.url === "/create") {
      let body = ""; req.on("data", (c) => { body += c; if (body.length > 20000) req.destroy(); });
      req.on("end", () => {
        try { const r = scaffold(JSON.parse(body), "."); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ dir: r.dir })); }
        catch (e) { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ error: e.message })); }
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  // Local only: bound to 127.0.0.1, so nothing else on the network can reach the generator.
  server.listen(port, "127.0.0.1", () => console.log(`\nRavenSyntha generator: http://127.0.0.1:${port}\n(press Ctrl+C to stop)\n`));
} else {
  console.log(`RavenSyntha — BlackMusic extension tools

  ravensyntha create <name> [--id raven.my-ext] [--author "You"] [--template ui|cli|ui+cli] [--dir .]
                            [--platforms desktop,mobile] [--os windows,linux,...] [--arch x64,arm64,...]
                            [--github https://github.com/you/repo] [--docs URL|README.md] [--api-min 1] [--api-max N]
  ravensyntha ui [--port 4177]
  ravensyntha validate [dir]
  ravensyntha pack [dir] [--out dir]
`);
}
