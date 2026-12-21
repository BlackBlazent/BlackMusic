/**
 * 3.1.0 (Part VIII §8.3, 8.5, 8.6) — the RavenSyntha extension manifest, and its validator.
 *
 * An extension package is UNTRUSTED INPUT. Nothing here runs it; the validator only decides whether a manifest is well-formed and whether
 * what it asks for is something BlackMusic can ever grant. Anything not on an allow-list is rejected, not ignored.
 */
export const MANIFEST_VERSION = 1;
export const BLACKMUSIC_API_VERSION = "3.1.0";
/** Integer version of the RavenSyntha extension API this host provides (bump on a contract change; see docs/RAVENSYNTHA_COMPATIBILITY.md). */
export const RAVENSYNTHA_API_VERSION = 1;

/** Hook groups an extension may declare it uses. Each maps to typed calls in the Hook Portal (hooks.ts). */
export const CAPABILITIES = [
  "playback.read", "playback.control", "library.read", "metadata.read", "metadata.write", "filmstrip.read", "stage.read", "lyrics.read",
  "ui.navigation", "ui.container", "ui.footer", "events.app", "events.navigation", "process.exec", "network.http", "storage",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Where an extension may act. "settings" is deliberately NOT here: Settings only manages extensions (§8.6). */
export const TARGETS = ["navigation:search", "navigation:services", "home", "playground", "local", "online", "library", "folder", "all"] as const;
export type Target = (typeof TARGETS)[number];

export const ENTRY_MODES = ["ui", "cli"] as const;
export type EntryMode = (typeof ENTRY_MODES)[number];
export const PLATFORMS = ["desktop", "mobile"] as const;
/** §19.8 — declarative only: listing an OS/architecture never grants access to a native API the host doesn't expose. */
export const OPERATING_SYSTEMS = ["windows", "macos", "linux", "android", "ios"] as const;
export const ARCHITECTURES = ["x64", "arm64", "x86", "arm"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const STACKS = ["react", "typescript", "javascript", "python", "rust", "powershell", "other"] as const;

export interface CommandDeclaration { name: string; usage: string; summary: string; details?: string; examples?: string[] }
export interface ConfigField { key: string; type: "string" | "number" | "boolean"; label: string; default?: string | number | boolean; secret?: boolean; description?: string }

export interface ExtensionManifest {
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  longDescription?: string;
  author: string;
  github?: string;
  license?: string;
  /** Path inside the package to an .svg icon (rendered ONLY through <img>, after validation). */
  icon?: string;
  stack: string[];
  entryModes: EntryMode[];
  targets: Target[];
  capabilities: Capability[];
  /** Things that need explicit user approval at install: programs it may start, hosts it may call. */
  permissions: { exec?: string[]; network?: string[] };
  platforms: Platform[];
  /** Script run in the sandbox (inside the package). Required for executable extensions; a manifest alone is not executable. */
  main?: string;
  cli?: { commands: CommandDeclaration[] };
  engines?: { blackmusic?: string };
  /** Documentation: an https URL, or a relative .md/.html file bundled in the package. */
  docs?: string;
  /** Supported operating systems / CPU architectures (declarative; omitted = no restriction declared). */
  os?: (typeof OPERATING_SYSTEMS)[number][];
  arch?: (typeof ARCHITECTURES)[number][];
  /** Minimum / maximum RavenSyntha API version this extension supports (integers; the host provides RAVENSYNTHA_API_VERSION). */
  api?: { min?: number; max?: number };
  configuration?: ConfigField[];
}

export interface ValidationResult { ok: boolean; errors: string[]; warnings: string[]; manifest?: ExtensionManifest }

const ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const PROGRAM_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/; // a bare program NAME — never a path, never shell syntax
const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;
const CMD_RE = /^[a-z][a-z0-9-]{0,31}$/;
const KNOWN = new Set(["manifestVersion", "id", "name", "version", "description", "longDescription", "author", "github", "license", "icon", "stack", "entryModes", "targets", "capabilities", "permissions", "platforms", "main", "cli", "engines", "configuration", "docs", "os", "arch", "api"]);

export const isSemver = (v: string): boolean => SEMVER_RE.test(v);

export function compareVersions(a: string, b: string): number {
  const pa = SEMVER_RE.exec(a), pb = SEMVER_RE.exec(b);
  if (!pa || !pb) return 0;
  for (let i = 1; i <= 3; i++) { const d = Number(pa[i]) - Number(pb[i]); if (d !== 0) return d < 0 ? -1 : 1; }
  if (pa[4] && !pb[4]) return -1; // a prerelease is lower than the release
  if (!pa[4] && pb[4]) return 1;
  return 0;
}

/** A safe, relative, in-package path (no absolute paths, no "..", no backslashes, no drive letters, bounded length). */
export function isSafePackagePath(p: unknown): p is string {
  if (typeof p !== "string" || p.length === 0 || p.length > 200) return false;
  if (p.startsWith("/") || p.includes("\\") || /^[A-Za-z]:/.test(p) || p.includes("\0")) return false;
  return p.split("/").every((seg) => seg !== ".." && seg !== "." && seg !== "");
}

const str = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
function list<T extends string>(v: unknown, allowed: readonly T[], label: string, errors: string[], required: boolean): T[] {
  if (v === undefined && !required) return [];
  if (!Array.isArray(v) || (required && v.length === 0)) { errors.push(`${label} must be a${required ? " non-empty" : ""} list.`); return []; }
  const out: T[] = [];
  for (const item of v) {
    if (typeof item === "string" && (allowed as readonly string[]).includes(item)) { if (!out.includes(item as T)) out.push(item as T); }
    else errors.push(`${label}: "${String(item)}" is not supported. Allowed: ${allowed.join(", ")}.`);
  }
  return out;
}

export function validateManifest(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["The manifest must be a JSON object."], warnings };
  const m = input as Record<string, unknown>;

  for (const k of Object.keys(m)) if (!KNOWN.has(k)) warnings.push(`Unknown field "${k}" was ignored.`);
  if (m.manifestVersion !== MANIFEST_VERSION) errors.push(`manifestVersion must be ${MANIFEST_VERSION}.`);
  if (typeof m.id !== "string" || !ID_RE.test(m.id) || m.id.length < 3 || m.id.length > 64) errors.push("id must be 3–64 characters: lowercase letters, digits and dashes, optionally dotted (e.g. \"raven.music-recognition\").");
  if (!str(m.name, 60)) errors.push("name is required (up to 60 characters).");
  if (typeof m.version !== "string" || !isSemver(m.version)) errors.push("version must be a semantic version like 1.0.0.");
  if (!str(m.description, 160)) errors.push("description is required (short, up to 160 characters).");
  if (m.longDescription !== undefined && !str(m.longDescription, 4000)) errors.push("longDescription must be text up to 4000 characters.");
  if (!str(m.author, 80)) errors.push("author is required.");
  if (m.github !== undefined && !(typeof m.github === "string" && /^https:\/\/github\.com\/[\w.-]+(\/[\w.-]+)?\/?$/.test(m.github))) errors.push("github must be an https://github.com/… link.");
  if (m.license !== undefined && !str(m.license, 40)) errors.push("license must be a short identifier such as MIT.");
  if (m.icon !== undefined && !(isSafePackagePath(m.icon) && /\.svg$/i.test(m.icon))) errors.push("icon must be a relative path to an .svg file inside the package.");

  const stack = Array.isArray(m.stack) ? (m.stack as unknown[]).filter((x): x is string => typeof x === "string") : [];
  if (!Array.isArray(m.stack) || stack.length === 0) errors.push("stack must list the technologies used (react, typescript, javascript, python, …).");
  for (const s of stack) if (!(STACKS as readonly string[]).includes(s)) warnings.push(`Technology "${s}" isn't one BlackMusic recognises; it is recorded as "other".`);

  const entryModes = list(m.entryModes, ENTRY_MODES, "entryModes", errors, true);
  const targetsRaw = Array.isArray(m.targets) ? m.targets : [];
  if (targetsRaw.some((t) => typeof t === "string" && /settings/i.test(t))) errors.push("Settings can't be an extension target — it is where extensions are managed.");
  const targets = targetsRaw.some((t) => typeof t === "string" && /settings/i.test(t)) ? [] : list(m.targets, TARGETS, "targets", errors, true);
  const capabilities = list(m.capabilities, CAPABILITIES, "capabilities", errors, false);
  const platforms = list(m.platforms, PLATFORMS, "platforms", errors, true);

  const permissions: ExtensionManifest["permissions"] = {};
  if (m.permissions !== undefined) {
    const p = m.permissions as Record<string, unknown>;
    if (!p || typeof p !== "object" || Array.isArray(p)) errors.push("permissions must be an object.");
    else {
      for (const k of Object.keys(p)) if (k !== "exec" && k !== "network") errors.push(`permissions.${k} is not a known permission.`);
      if (p.exec !== undefined) {
        if (!Array.isArray(p.exec) || !p.exec.every((x) => typeof x === "string" && PROGRAM_RE.test(x))) errors.push("permissions.exec must be a list of bare program names (e.g. \"mytool\") — no paths, no shell syntax.");
        else permissions.exec = [...new Set(p.exec as string[])];
      }
      if (p.network !== undefined) {
        if (!Array.isArray(p.network) || !p.network.every((x) => typeof x === "string" && HOST_RE.test(x))) errors.push("permissions.network must be a list of host names (e.g. \"api.example.com\").");
        else permissions.network = [...new Set((p.network as string[]).map((h) => h.toLowerCase()))];
      }
    }
  }
  if (capabilities.includes("process.exec") && !permissions.exec?.length) errors.push("capability process.exec needs permissions.exec to name the programs it may start.");
  if (capabilities.includes("network.http") && !permissions.network?.length) errors.push("capability network.http needs permissions.network to name the hosts it may call.");
  if (permissions.exec?.length && !capabilities.includes("process.exec")) errors.push("permissions.exec is set but the process.exec capability isn't declared.");
  if (permissions.network?.length && !capabilities.includes("network.http")) errors.push("permissions.network is set but the network.http capability isn't declared.");
  if (capabilities.includes("process.exec") && !platforms.includes("desktop")) errors.push("process.exec is desktop-only; declare platforms: [\"desktop\"] (and not mobile) for this extension.");
  if (capabilities.includes("process.exec") && platforms.includes("mobile")) errors.push("process.exec is desktop-only and can't be offered on mobile.");

  if (entryModes.includes("ui") && !capabilities.some((c) => c.startsWith("ui."))) warnings.push("The extension declares a UI entry mode but no ui.* capability, so it will have no visible area.");
  if (m.main !== undefined && !(isSafePackagePath(m.main) && /\.(js|mjs)$/i.test(m.main))) errors.push("main must be a relative path to a .js file inside the package.");

  let cli: ExtensionManifest["cli"];
  if (m.cli !== undefined) {
    const c = m.cli as { commands?: unknown };
    if (!c || !Array.isArray(c.commands)) errors.push("cli.commands must be a list.");
    else {
      const seen = new Set<string>();
      const cmds: CommandDeclaration[] = [];
      for (const d of c.commands as Record<string, unknown>[]) {
        if (!d || typeof d.name !== "string" || !CMD_RE.test(d.name) || !str(d.usage, 120) || !str(d.summary, 160)) { errors.push("Each cli command needs a lowercase name, usage and summary."); continue; }
        if (seen.has(d.name)) { errors.push(`cli command "${d.name}" is declared twice.`); continue; }
        seen.add(d.name);
        cmds.push({ name: d.name, usage: d.usage as string, summary: d.summary as string, details: typeof d.details === "string" ? d.details.slice(0, 1000) : undefined, examples: Array.isArray(d.examples) ? (d.examples as unknown[]).filter((e): e is string => typeof e === "string").slice(0, 6) : undefined });
      }
      cli = { commands: cmds };
    }
  }
  if (entryModes.includes("cli") && !cli?.commands.length) warnings.push("The extension declares a CLI entry mode but no commands.");

  let configuration: ConfigField[] | undefined;
  if (m.configuration !== undefined) {
    if (!Array.isArray(m.configuration)) errors.push("configuration must be a list.");
    else {
      configuration = [];
      for (const f of m.configuration as Record<string, unknown>[]) {
        if (!f || typeof f.key !== "string" || !/^[a-zA-Z][\w.-]{0,40}$/.test(f.key) || !["string", "number", "boolean"].includes(f.type as string) || !str(f.label, 80)) { errors.push("Each configuration field needs a key, a type (string/number/boolean) and a label."); continue; }
        configuration.push({ key: f.key, type: f.type as ConfigField["type"], label: f.label as string, default: f.default as ConfigField["default"], secret: f.secret === true, description: typeof f.description === "string" ? f.description.slice(0, 300) : undefined });
      }
    }
  }

  if (m.docs !== undefined && !(typeof m.docs === "string" && (/^https:\/\/[^\s]{4,300}$/.test(m.docs) || (isSafePackagePath(m.docs) && /\.(md|html?)$/i.test(m.docs))))) errors.push("docs must be an https:// URL or a relative .md/.html file inside the package.");
  const os = m.os === undefined ? undefined : list(m.os, OPERATING_SYSTEMS, "os", errors, false);
  const arch = m.arch === undefined ? undefined : list(m.arch, ARCHITECTURES, "arch", errors, false);
  if (os) {
    if (os.some((x) => x === "android" || x === "ios") && !platforms.includes("mobile")) errors.push('os lists a mobile system but platforms does not include "mobile".');
    if (os.some((x) => x === "windows" || x === "macos" || x === "linux") && !platforms.includes("desktop")) errors.push('os lists a desktop system but platforms does not include "desktop".');
  }
  let api: ExtensionManifest["api"];
  if (m.api !== undefined) {
    const a = m.api as { min?: unknown; max?: unknown };
    const isVer = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1;
    if (!a || typeof a !== "object" || (a.min !== undefined && !isVer(a.min)) || (a.max !== undefined && !isVer(a.max))) errors.push("api.min / api.max must be whole numbers of 1 or more.");
    else if (a.min !== undefined && a.max !== undefined && (a.min as number) > (a.max as number)) errors.push("api.min can't be greater than api.max.");
    else if (a.min !== undefined && (a.min as number) > RAVENSYNTHA_API_VERSION) errors.push(`This extension needs RavenSyntha API ${a.min} or newer (this BlackMusic provides ${RAVENSYNTHA_API_VERSION}).`);
    else if (a.max !== undefined && (a.max as number) < RAVENSYNTHA_API_VERSION) errors.push(`This extension was built for RavenSyntha API ${a.max} or older and isn't compatible with this BlackMusic (API ${RAVENSYNTHA_API_VERSION}).`);
    else api = { min: a.min as number | undefined, max: a.max as number | undefined };
  }

  let engines: ExtensionManifest["engines"];
  if (m.engines !== undefined) {
    const e = m.engines as { blackmusic?: unknown };
    if (e && typeof e.blackmusic === "string") {
      const min = /^>=\s*(\d+\.\d+\.\d+)$/.exec(e.blackmusic);
      if (!min) errors.push("engines.blackmusic must look like \">=3.1.0\".");
      else if (compareVersions(BLACKMUSIC_API_VERSION, min[1]) < 0) errors.push(`This extension needs BlackMusic ${min[1]} or newer (this is ${BLACKMUSIC_API_VERSION}).`);
      else engines = { blackmusic: e.blackmusic };
    }
  }

  if (errors.length) return { ok: false, errors, warnings };
  return {
    ok: true, errors, warnings,
    manifest: {
      manifestVersion: 1, id: m.id as string, name: (m.name as string).trim(), version: m.version as string, description: (m.description as string).trim(),
      longDescription: m.longDescription as string | undefined, author: (m.author as string).trim(), github: m.github as string | undefined, license: m.license as string | undefined,
      icon: m.icon as string | undefined, stack: stack.map((s) => ((STACKS as readonly string[]).includes(s) ? s : "other")), entryModes, targets, capabilities, permissions, platforms,
      main: m.main as string | undefined, cli, engines, configuration,
      docs: m.docs as string | undefined, os, arch, api,
    },
  };
}
