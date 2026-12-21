// RavenSyntha — package builder. Zero dependencies. Produces a `.raven` file (a standard ZIP with a manifest.json at its root).
//
// Algorithm (the "extension generation / build algorithm" of Part VIII §8.3):
//   1. read <dir>/manifest.json and VALIDATE it (same rules BlackMusic applies at install time);
//   2. walk the project, honouring .ravensynthaignore (+ always excluding node_modules, .git, *.raven, the ignore file's own matches);
//   3. verify the files the manifest points at exist (main, icon) and that the icon is a safe .svg;
//   4. refuse symlinks, unsafe paths and anything over the size limits BlackMusic will enforce when unpacking;
//   5. write a deterministic ZIP (sorted entries, fixed timestamps) with CRC-32, deflate for text, stored for already-compressed files;
//   6. emit <id>-<version>.raven and print its SHA-256 so a release can be checked.
import { readFileSync, readdirSync, lstatSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { validateManifest, isSafePackagePath } from "./manifest.mjs";
import { validateSvg } from "./svg.mjs";

export const LIMITS = { maxEntries: 400, maxFileBytes: 5 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024 };
const ALWAYS_IGNORE = ["node_modules", ".git", ".DS_Store", "*.raven", ".ravensynthaignore"];
const STORED_EXT = /\.(png|jpe?g|gif|webp|mp3|ogg|flac|zip|raven|woff2?)$/i;

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Gitignore-lite: `name`, `dir/`, `*.ext`, `path/to/file`, `#` comments. Enough for packaging; intentionally simple and predictable. */
export function makeIgnore(text) {
  const rules = [...ALWAYS_IGNORE, ...text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))];
  const res = rules.map((r) => {
    const dirOnly = r.endsWith("/");
    const body = r.replace(/\/$/, "").replace(/^\//, "");
    const rx = new RegExp("(^|/)" + body.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + (dirOnly ? "(/|$)" : "(/|$)"));
    return rx;
  });
  return (relPath) => res.some((rx) => rx.test(relPath));
}

function walk(root, ignored) {
  const out = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join("/");
      if (ignored(rel)) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) throw new Error(`Symbolic links aren't allowed in a package: ${rel}`);
      if (st.isDirectory()) visit(full);
      else if (st.isFile()) out.push({ rel, full, size: st.size });
    }
  };
  visit(root);
  return out;
}

export function buildPackage(dir) {
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error("No manifest.json found in " + dir);
  let manifestJson;
  try { manifestJson = JSON.parse(readFileSync(manifestPath, "utf8")); } catch (e) { throw new Error("manifest.json isn't valid JSON: " + e.message); }
  const v = validateManifest(manifestJson);
  if (!v.ok) throw new Error("manifest.json is invalid:\n  - " + v.errors.join("\n  - "));

  const ignoreFile = join(dir, ".ravensynthaignore");
  const ignored = makeIgnore(existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : "");
  const files = walk(dir, ignored);
  if (files.length > LIMITS.maxEntries) throw new Error(`Too many files (${files.length}; the limit is ${LIMITS.maxEntries}).`);
  const paths = new Set(files.map((f) => f.rel));
  const m = v.manifest;
  for (const [label, p] of [["main", m.main], ["icon", m.icon]]) if (p && !paths.has(p)) throw new Error(`manifest.${label} points to "${p}", which isn't in the package (check .ravensynthaignore).`);
  if (!paths.has("manifest.json")) throw new Error("manifest.json was excluded by .ravensynthaignore.");
  if (m.main === undefined && m.entryModes.length > 0) v.warnings.push("No \"main\" script: this package is a manifest only and won't run anything.");

  let total = 0;
  const entries = [];
  for (const f of files) {
    if (!isSafePackagePath(f.rel)) throw new Error(`Unsafe file name: ${f.rel}`);
    if (f.size > LIMITS.maxFileBytes) throw new Error(`${f.rel} is larger than ${LIMITS.maxFileBytes / 1048576} MB.`);
    total += f.size;
    if (total > LIMITS.maxTotalBytes) throw new Error("The package would unpack to more than " + LIMITS.maxTotalBytes / 1048576 + " MB.");
    const data = readFileSync(f.full);
    if (f.rel === m.icon) { const bad = validateSvg(data.toString("utf8")); if (bad) throw new Error(`icon ${f.rel} was rejected: ${bad}`); }
    entries.push({ name: f.rel, data });
  }
  return { manifest: m, warnings: v.warnings, bytes: writeZip(entries), fileCount: entries.length, totalBytes: total };
}

export function writeZip(entries) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : 1));
  const local = [], central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (1 << 5) | 1 | ((2026 - 1980) << 9); // fixed timestamp → reproducible builds
  for (const e of sorted) {
    const name = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const deflated = STORED_EXT.test(e.name) ? null : deflateRawSync(e.data, { level: 9 });
    const useDeflate = deflated && deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    local.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(sorted.length, 8); end.writeUInt16LE(sorted.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

export function packDirectory(dir, outDir = ".") {
  const built = buildPackage(dir);
  const file = join(outDir, `${built.manifest.id}-${built.manifest.version}.raven`);
  writeFileSync(file, built.bytes);
  const sha256 = createHash("sha256").update(built.bytes).digest("hex");
  return { file, sha256, ...built };
}
