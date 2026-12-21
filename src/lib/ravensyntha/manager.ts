import { BLACKMUSIC_API_VERSION, compareVersions, validateManifest, type ExtensionManifest } from "./manifest";
import { readZip, ZipError } from "./zip";
import { validateSvg } from "./svg";
import { callHook, canSubscribe, cleanUi, HookError, type CallContext, type HostBridge, type UiArea, type UiNode } from "./hooks";
import { SandboxHost } from "./sandbox";
import { registerCommandDocs, unregisterCommandDocs } from "@/lib/terminal/cli";
import { getExtensionStore } from "./store";
import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";

/**
 * 3.1.0 (Part VIII §8.12) — the RavenSyntha runtime: installation, validation, activation, deactivation, enable/disable, configuration,
 * updates, removal and error reporting, with every extension in its own lifecycle. A failing extension is contained: its error is recorded
 * on ITS record and the rest of BlackMusic carries on.
 *
 * Status:  disabled → (enable) → inactive → (activate) → active.   error / killed are terminal until the user acts.
 */
export type ExtStatus = "disabled" | "inactive" | "activating" | "active" | "error" | "killed";
export interface ExtState { enabled: boolean; grants: { exec: string[]; network: string[] }; config: Record<string, string | number | boolean>; installedAt: number; updatedAt: number }
export interface InstalledExtension {
  manifest: ExtensionManifest;
  /** "package" = a real, executable `.raven`/`.zip`; "manifest" = a development manifest with no code (can't run anything). */
  kind: "package" | "manifest";
  main?: string;
  iconUrl?: string;
  state: ExtState;
  status: ExtStatus;
  error?: string;
  warnings: string[];
}

export interface GlobalState { systemEnabled: boolean }
const GLOBAL_KEY = "blackmusic:extensions:global:v1";
export const loadGlobal = (): GlobalState => { try { const r = JSON.parse(localStorage.getItem(GLOBAL_KEY) ?? "null"); return { systemEnabled: r?.systemEnabled !== false }; } catch { return { systemEnabled: true }; } };
const saveGlobal = (g: GlobalState) => { try { localStorage.setItem(GLOBAL_KEY, JSON.stringify(g)); } catch { /* ignore */ } };

/** Programs that can run arbitrary code — approval gets a stronger warning. */
export const INTERPRETERS = new Set(["powershell", "pwsh", "cmd", "bash", "sh", "zsh", "fish", "python", "python3", "node", "deno", "ruby", "perl", "wsl", "mshta", "cscript", "wscript", "rundll32", "regsvr32"]);

export type InstallPreview =
  | { ok: false; errors: string[] }
  | { ok: true; manifest: ExtensionManifest; kind: "package" | "manifest"; warnings: string[]; replaces?: { version: string; downgrade: boolean }; needsApproval: { exec: string[]; network: string[] }; interpreters: string[]; commit: (approved: { exec: string[]; network: string[] }) => Promise<InstalledExtension> };

type Listener = () => void;

export class ExtensionManager {
  private items = new Map<string, InstalledExtension>();
  private hosts = new Map<string, SandboxHost>();
  private subs = new Map<string, Set<string>>();
  private ui = new Map<string, Partial<Record<UiArea, UiNode>>>();
  private listeners = new Set<Listener>();
  private global = loadGlobal();
  private snapshot: { items: InstalledExtension[]; global: GlobalState; version: number } = { items: [], global: this.global, version: 0 };
  private version = 0;

  private bridge: () => HostBridge;
  private hooks: { onProposal?: (id: string, patch: unknown, source: string) => Promise<"opened" | "unavailable">; onUiChange?: () => void };

  constructor(bridge: () => HostBridge, hooks: { onProposal?: (id: string, patch: unknown, source: string) => Promise<"opened" | "unavailable">; onUiChange?: () => void } = {}) {
    this.bridge = bridge;
    this.hooks = hooks;
  }

  // ---- store subscription (useSyncExternalStore-friendly) ----------------------------------------------------------------------
  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getSnapshot = () => this.snapshot;
  private emit() {
    this.version++;
    this.snapshot = { items: [...this.items.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name)), global: this.global, version: this.version };
    for (const l of this.listeners) l();
  }
  getUi(id: string, area: UiArea): UiNode | undefined { return this.ui.get(id)?.[area]; }
  /** Active extensions' UI for one area, optionally limited to those whose manifest targets `page` (or "all"). */
  uiEntries(area: UiArea, page?: string): { id: string; name: string; iconUrl?: string; node: UiNode }[] {
    if (!this.global.systemEnabled) return [];
    // An extension's container interface belongs to the Playground (icon → popup) and nowhere else; targets only govern the navigation / footer slots.
    if (area === "container" && page !== undefined && page !== "playground") return [];
    return [...this.items.values()]
      .filter((e) => e.status === "active" && (!page || e.manifest.targets.includes("all") || (e.manifest.targets as string[]).includes(page)))
      .flatMap((e) => { const n = this.ui.get(e.manifest.id)?.[area]; return n ? [{ id: e.manifest.id, name: e.manifest.name, iconUrl: e.iconUrl, node: n }] : []; });
  }

  private platform(): "desktop" | "mobile" { return isTauri() && !isMobileOs() ? "desktop" : isMobileOs() ? "mobile" : "desktop"; }
  /** Best-effort host OS from the user agent (declarative `os` lists are checked against it; an unknown host is never blocked). */
  private hostOs(): "windows" | "macos" | "linux" | "android" | "ios" | null {
    const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
    if (/android/i.test(ua)) return "android";
    if (/iphone|ipad|ipod/i.test(ua)) return "ios";
    if (/windows/i.test(ua)) return "windows";
    if (/mac os x|macintosh/i.test(ua)) return "macos";
    if (/linux|x11/i.test(ua)) return "linux";
    return null;
  }
  private runsHere(m: ExtensionManifest) {
    if (!m.platforms.includes(this.platform())) return false;
    const os = this.hostOs();
    return !(m.os && m.os.length > 0 && os && !m.os.includes(os)); // §19.8: a declared OS list is enforced; no declaration = no restriction
  }

  // ---- loading ------------------------------------------------------------------------------------------------------------------
  async loadAll(): Promise<void> {
    const store = getExtensionStore();
    let ids: string[] = [];
    try { ids = await store.list(); } catch { ids = []; }
    for (const id of ids) {
      try {
        const stored = await store.load(id);
        const parsed = stored.state ? (JSON.parse(stored.state) as { state?: ExtState; devManifest?: unknown }) : {};
        let ext: InstalledExtension | null = null;
        if (stored.packageBytes) ext = await this.fromPackage(stored.packageBytes, parsed.state);
        else if (parsed.devManifest) ext = this.fromManifest(parsed.devManifest, parsed.state);
        if (ext) this.items.set(ext.manifest.id, ext);
      } catch (e) {
        // A damaged install is reported, never fatal: the rest still load.
        console.warn("[RavenSyntha] couldn't load", id, e);
      }
    }
    this.emit();
    await this.activateAll();
  }

  private defaultState(): ExtState { const now = Date.now(); return { enabled: false, grants: { exec: [], network: [] }, config: {}, installedAt: now, updatedAt: now }; }

  private async fromPackage(bytes: Uint8Array, prior?: ExtState): Promise<InstalledExtension> {
    const files = await readZip(bytes);
    const byPath = new Map(files.map((f) => [f.path, f.data]));
    const raw = byPath.get("manifest.json");
    if (!raw) throw new Error("The package has no manifest.json at its root.");
    let json: unknown;
    try { json = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new Error("manifest.json isn't valid JSON."); }
    const v = validateManifest(json);
    if (!v.ok || !v.manifest) throw new Error(v.errors.join(" "));
    const m = v.manifest;
    let main: string | undefined;
    if (m.main) {
      const data = byPath.get(m.main);
      if (!data) throw new Error(`The package doesn't contain its main script (${m.main}).`);
      if (data.length > 1024 * 1024) throw new Error("The main script is larger than 1 MB.");
      main = new TextDecoder("utf-8", { fatal: true }).decode(data);
    }
    let iconUrl: string | undefined;
    if (m.icon) {
      const data = byPath.get(m.icon);
      if (!data) throw new Error(`The package doesn't contain its icon (${m.icon}).`);
      const svg = new TextDecoder().decode(data);
      const bad = validateSvg(svg);
      if (bad) throw new Error(`The extension icon was rejected: ${bad}.`);
      iconUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })); // shown only via <img>, where scripts never run
    }
    const state = this.sanitizeState(prior, m);
    return { manifest: m, kind: "package", main, iconUrl, state, status: state.enabled ? "inactive" : "disabled", warnings: v.warnings };
  }

  private fromManifest(json: unknown, prior?: ExtState): InstalledExtension {
    const v = validateManifest(json);
    if (!v.ok || !v.manifest) throw new Error(v.errors.join(" "));
    const state = this.sanitizeState(prior, v.manifest);
    return { manifest: v.manifest, kind: "manifest", state: { ...state, enabled: false }, status: "disabled", warnings: [...v.warnings, "Manifest only — it contains no code, so it can't run. Use a .raven / .zip package for a working extension."] };
  }

  /** Grants survive only for what the (possibly updated) manifest still declares; anything new needs fresh approval. */
  private sanitizeState(prior: ExtState | undefined, m: ExtensionManifest): ExtState {
    const base = prior ?? this.defaultState();
    return { ...base, grants: { exec: (base.grants?.exec ?? []).filter((p) => m.permissions.exec?.includes(p)), network: (base.grants?.network ?? []).filter((h) => m.permissions.network?.includes(h)) }, config: base.config ?? {} };
  }

  // ---- install ------------------------------------------------------------------------------------------------------------------
  /** Step 1: validate and preview (nothing is stored, nothing runs). Step 2 (`commit`): store after the user has reviewed permissions. */
  async preview(input: { bytes?: Uint8Array; manifestJson?: unknown }): Promise<InstallPreview> {
    try {
      const ext = input.bytes ? await this.fromPackage(input.bytes) : this.fromManifest(input.manifestJson);
      const m = ext.manifest;
      if (!this.runsHere(m)) return { ok: false, errors: [`"${m.name}" is built for ${m.os && m.os.length ? m.os.join(" / ") : m.platforms.join(" / ")} only and can't be installed on this device.`] };
      const existing = this.items.get(m.id);
      const replaces = existing ? { version: existing.manifest.version, downgrade: compareVersions(m.version, existing.manifest.version) < 0 } : undefined;
      const exec = (m.permissions.exec ?? []).filter((p) => !(existing?.state.grants.exec.includes(p)));
      const network = (m.permissions.network ?? []).filter((h) => !(existing?.state.grants.network.includes(h)));
      return {
        ok: true, manifest: m, kind: ext.kind, warnings: ext.warnings, replaces, needsApproval: { exec, network }, interpreters: (m.permissions.exec ?? []).filter((p) => INTERPRETERS.has(p.toLowerCase())),
        commit: (approved) => this.commit(ext, input.bytes, approved),
      };
    } catch (e) {
      return { ok: false, errors: [e instanceof ZipError || e instanceof Error ? e.message : String(e)] };
    }
  }

  private async commit(ext: InstalledExtension, bytes: Uint8Array | undefined, approved: { exec: string[]; network: string[] }): Promise<InstalledExtension> {
    const m = ext.manifest;
    const existing = this.items.get(m.id);
    if (existing) await this.deactivate(m.id, "Updated");
    const prior = existing?.state;
    const state: ExtState = {
      ...(prior ?? this.defaultState()), updatedAt: Date.now(),
      grants: { exec: [...new Set([...(prior?.grants.exec ?? []), ...approved.exec])].filter((p) => m.permissions.exec?.includes(p)), network: [...new Set([...(prior?.grants.network ?? []), ...approved.network])].filter((h) => m.permissions.network?.includes(h)) },
      enabled: ext.kind === "package" ? (prior?.enabled ?? true) : false,
    };
    const store = getExtensionStore();
    // Part XIX §19.7 step 10: if any step of the install fails, put back exactly what was there before (or remove a half-written fresh install).
    let before: { packageBytes?: Uint8Array | null; state?: string | null } | null = null;
    if (existing) { try { before = await store.load(m.id); } catch { before = null; } }
    try {
      if (bytes) await store.savePackage(m.id, bytes);
      await store.saveState(m.id, JSON.stringify(ext.kind === "manifest" ? { state, devManifest: m } : { state }));
    } catch (e) {
      try {
        if (existing && before) {
          if (before.packageBytes) await store.savePackage(m.id, before.packageBytes);
          if (before.state) await store.saveState(m.id, before.state);
        } else if (!existing) {
          await store.remove(m.id);
        }
      } catch { /* best effort — the in-memory state below is still restored */ }
      if (existing && this.canRun(existing) && existing.status !== "active") await this.activate(m.id).catch(() => undefined);
      throw new Error(`Couldn't install “${m.name}” — nothing was changed${existing ? "; the previous version is still installed" : ""}. (${e instanceof Error ? e.message : String(e)})`);
    }
    if (existing?.iconUrl) URL.revokeObjectURL(existing.iconUrl);
    const installed: InstalledExtension = { ...ext, state, status: state.enabled ? "inactive" : "disabled" };
    this.items.set(m.id, installed);
    this.emit();
    if (this.canRun(installed)) await this.activate(m.id);
    return this.items.get(m.id)!;
  }

  // ---- lifecycle ----------------------------------------------------------------------------------------------------------------
  private canRun(e: InstalledExtension) { return this.global.systemEnabled && e.kind === "package" && e.state.enabled && Boolean(e.main) && this.runsHere(e.manifest); }

  private async persistState(e: InstalledExtension) {
    await getExtensionStore().saveState(e.manifest.id, JSON.stringify(e.kind === "manifest" ? { state: e.state, devManifest: e.manifest } : { state: e.state })).catch(() => undefined);
  }

  private setStatus(id: string, status: ExtStatus, error?: string) {
    const e = this.items.get(id);
    if (!e) return;
    this.items.set(id, { ...e, status, error });
    this.emit();
  }

  async activateAll() { for (const e of [...this.items.values()]) if (this.canRun(e) && e.status !== "active") await this.activate(e.manifest.id); }

  async activate(id: string): Promise<void> {
    const e = this.items.get(id);
    if (!e || !this.canRun(e) || this.hosts.has(id) || !e.main) return;
    this.setStatus(id, "activating");
    const ctxFor = (): CallContext => ({ manifest: this.items.get(id)!.manifest, grants: this.items.get(id)!.state.grants });
    try {
      const host = new SandboxHost(e.main, { id, name: e.manifest.name, version: e.manifest.version }, {
        onCall: (method, args) => this.dispatch(id, ctxFor(), method, args),
        onFatal: (reason) => { if (this.hosts.get(id) === host) { this.cleanup(id); this.setStatus(id, "killed", reason); } },
      });
      this.hosts.set(id, host);
      await host.lifecycle("activate");
      if (e.manifest.cli?.commands.length) registerCommandDocs(`ext:${e.manifest.name}`, e.manifest.cli.commands.map((c) => ({ ...c })));
      this.setStatus(id, "active");
      this.hooks.onUiChange?.();
    } catch (err) {
      this.hosts.get(id)?.kill("It failed to start.");
      this.cleanup(id);
      this.setStatus(id, "error", err instanceof Error ? err.message : String(err));
    }
  }

  private cleanup(id: string) {
    this.hosts.delete(id); this.subs.delete(id); this.ui.delete(id);
    const e = this.items.get(id);
    if (e) unregisterCommandDocs(`ext:${e.manifest.name}`);
    this.hooks.onUiChange?.();
  }

  async deactivate(id: string, reason = "Deactivated"): Promise<void> {
    const host = this.hosts.get(id);
    if (host) { try { await host.lifecycle("deactivate", 3000); } catch { /* it gets killed regardless */ } host.kill(reason); }
    this.cleanup(id);
    const e = this.items.get(id);
    if (e && e.status !== "error") this.setStatus(id, e.state.enabled ? "inactive" : "disabled");
  }

  /** "Kill This": stop one RUNNING extension immediately (it stays installed, and stays enabled — it just isn't running). */
  kill(id: string) { const h = this.hosts.get(id); if (h) h.kill("Killed by you."); }

  async setEnabled(id: string, enabled: boolean) {
    const e = this.items.get(id); if (!e) return;
    const next = { ...e, state: { ...e.state, enabled: enabled && e.kind === "package", updatedAt: Date.now() } };
    this.items.set(id, next); await this.persistState(next);
    if (!enabled) await this.deactivate(id); else { this.setStatus(id, "inactive"); await this.activate(id); }
    this.emit();
  }

  /** "Disable All Extensions": every extension is switched off (flags persist). The extension SYSTEM itself stays available. */
  async disableAll() { for (const id of [...this.items.keys()]) await this.setEnabled(id, false); }

  /** "Disable Extension System": stops everything, hides the UI, blocks activation — installed packages and settings are all preserved. */
  async setSystemEnabled(on: boolean) {
    this.global = { systemEnabled: on }; saveGlobal(this.global);
    if (!on) for (const id of [...this.hosts.keys()]) await this.deactivate(id, "Extension system disabled");
    else await this.activateAll();
    this.emit();
  }

  async remove(id: string) {
    const e = this.items.get(id); if (!e) return;
    await this.deactivate(id, "Removed");
    if (e.iconUrl) URL.revokeObjectURL(e.iconUrl);
    await getExtensionStore().remove(id).catch(() => undefined);
    this.items.delete(id);
    this.emit();
  }

  async setGrant(id: string, kind: "exec" | "network", value: string, allowed: boolean) {
    const e = this.items.get(id); if (!e) return;
    const declared = (kind === "exec" ? e.manifest.permissions.exec : e.manifest.permissions.network) ?? [];
    if (!declared.includes(value)) return;
    const cur = new Set(e.state.grants[kind]); if (allowed) cur.add(value); else cur.delete(value);
    const next = { ...e, state: { ...e.state, grants: { ...e.state.grants, [kind]: [...cur] } } };
    this.items.set(id, next); await this.persistState(next); this.emit();
  }

  async setConfig(id: string, key: string, value: string | number | boolean) {
    const e = this.items.get(id); if (!e || !e.manifest.configuration?.some((f) => f.key === key)) return;
    const next = { ...e, state: { ...e.state, config: { ...e.state.config, [key]: value } } };
    this.items.set(id, next); await this.persistState(next); this.emit();
  }

  // ---- portal wiring ------------------------------------------------------------------------------------------------------------
  private async dispatch(id: string, ctx: CallContext, method: string, args: unknown[]): Promise<unknown> {
    if (!this.global.systemEnabled) throw new HookError("denied", "The extension system is disabled.");
    if (method === "events.subscribe") {
      const name = typeof args[0] === "string" ? args[0] : "";
      if (!canSubscribe(ctx.manifest, name)) throw new HookError("denied", `This extension can't subscribe to "${name}".`);
      const set = this.subs.get(id) ?? new Set<string>(); set.add(name); this.subs.set(id, set);
      return null;
    }
    if (method === "config.get") return this.items.get(id)?.state.config ?? {};
    if (method === "ui.setNavigation" || method === "ui.setContainer" || method === "ui.setFooter") {
      await callHook(this.bridge(), ctx, method, []); // capability check
      const area = method.replace("ui.set", "").toLowerCase() as UiArea; // ui.setContainer → "container"
      const clean = args[0] === null || args[0] === undefined ? undefined : cleanUi(args[0]);
      const cur = { ...(this.ui.get(id) ?? {}) };
      if (clean) cur[area] = clean; else delete cur[area];
      this.ui.set(id, cur);
      this.hooks.onUiChange?.();
      this.emit();
      return null;
    }
    if (method === "metadata.propose") {
      await callHook({ ...this.bridge(), metadata: { ...this.bridge().metadata, propose: async () => "opened" } }, ctx, "metadata.propose", args); // validates caps + fields
      const patch = (await import("./hooks")).cleanMetadataPatch(args[1]);
      return this.hooks.onProposal ? this.hooks.onProposal(String(args[0]), patch, ctx.manifest.name) : "unavailable";
    }
    return callHook(this.bridge(), ctx, method, args);
  }

  /** Broadcast an app event to the extensions that subscribed to it (and are allowed to). */
  publish(event: string, payload: unknown) {
    if (!this.global.systemEnabled) return;
    for (const [id, names] of this.subs) if (names.has(event)) this.hosts.get(id)?.sendEvent(event, payload);
  }

  /** UI button/input events from the host-rendered extension UI go back to the extension. */
  sendAction(id: string, actionId: string, value?: unknown) { this.hosts.get(id)?.sendAction(actionId, value); }

  /** Run an extension's CLI command (the terminal calls this for commands registered by extensions). */
  async runCommand(name: string, args: string[]): Promise<string[]> {
    for (const [id, host] of this.hosts) {
      const e = this.items.get(id);
      if (e?.manifest.cli?.commands.some((c) => c.name === name)) return host.runCommand(name, args);
    }
    throw new Error(`No running extension provides "${name}".`);
  }

  hasCommand(name: string): boolean {
    return [...this.hosts.keys()].some((id) => this.items.get(id)?.manifest.cli?.commands.some((c) => c.name === name));
  }

  readonly apiVersion = BLACKMUSIC_API_VERSION;
}
