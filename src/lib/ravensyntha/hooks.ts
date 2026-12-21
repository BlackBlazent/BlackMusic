import type { Capability, ExtensionManifest } from "./manifest";

/**
 * 3.1.0 (Part VIII §8.8, 8.9) — the Hook Portal. This is the ONLY surface an extension can reach:
 *
 *    extension (sandbox)  →  BlackMusic Extension API  →  Hook Portal  →  permission validation  →  HostBridge (core services)
 *
 * Every method below is listed in HOOKS with the capability it needs; a call from an extension that didn't declare that capability (or
 * whose user-granted exec/network allow-lists don't cover it) is refused before it touches the app. Extensions never get app state, React
 * contexts or the DOM — only plain, copied data (`TrackInfo` etc.) and the actions the portal explicitly offers. These are real
 * capabilities of the current code base (see docs/RAVENSYNTHA_HOOKS.md), not imaginary ones.
 */
export interface TrackInfo { id: string; title: string; artist: string; album: string; duration: number; source: "local" | "online"; provider?: string; hasArtwork: boolean }
export interface PlaybackState { isPlaying: boolean; position: number; duration: number; volume: number; shuffle: boolean; repeat: "off" | "queue" | "track"; track: TrackInfo | null }
export interface MetadataFields { title?: string; artist?: string; album?: string; albumArtist?: string; genre?: string; year?: number; trackNumber?: number; composer?: string }
export interface StageState { mode: "audio" | "video"; hasArtwork: boolean }
export interface LyricsState { available: boolean; lineCount: number; currentLine?: string }
/** Lyrics of the CURRENT track, when BlackMusic has them (a lyrics provider, a .lrc file, or a whisper transcription). */
export interface LyricsLines { trackId: string | null; lines: string[] }
export interface ExecResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }
export interface FetchResult { status: number; ok: boolean; text: string }

/** A declarative UI description. Extensions never inject DOM or script into the app; the host renders this tree with its own components. */
export type UiNode =
  | { type: "text"; text: string; tone?: "normal" | "muted" | "accent" | "error" }
  | { type: "heading"; text: string }
  | { type: "button"; id: string; label: string; disabled?: boolean }
  | { type: "input"; id: string; placeholder?: string; value?: string }
  | { type: "progress"; value: number; label?: string }
  | { type: "list"; items: { id?: string; title: string; subtitle?: string }[] }
  | { type: "row"; children: UiNode[] }
  | { type: "column"; children: UiNode[] };

export type UiArea = "navigation" | "container" | "footer";

export interface HostBridge {
  playback: {
    state(): PlaybackState;
    queue(): TrackInfo[];
    play(): void; pause(): void; toggle(): void; next(): void; previous(): void; seek(seconds: number): void; setVolume(v: number): void;
    playTrack(id: string): boolean;
  };
  library: { tracks(q?: string, limit?: number): TrackInfo[]; playlists(): { id: string; name: string; trackIds: string[] }[]; trackPath(id: string): string | null };
  metadata: { get(id: string): (MetadataFields & { id: string }) | null; propose(id: string, patch: MetadataFields, source: string): Promise<"opened" | "unavailable"> };
  filmstrip: { tracks(): TrackInfo[] };
  stage: { state(): StageState };
  lyrics: { state(): LyricsState; lines(): LyricsLines };
  ui: { notify(extensionName: string, title: string, body: string): void };
  exec(program: string, args: string[], opts: { timeoutMs: number }): Promise<ExecResult>;
  fetch(url: string, init: { method: string; headers?: Record<string, string>; body?: string }): Promise<FetchResult>;
  storage: { get(extId: string, key: string): string | null; set(extId: string, key: string, value: string): void; remove(extId: string, key: string): void; bytesUsed(extId: string): number };
  desktop: boolean;
}

export class HookError extends Error {
  code: "denied" | "invalid" | "unavailable" | "failed";
  constructor(code: "denied" | "invalid" | "unavailable" | "failed", message: string) { super(message); this.code = code; }
}

export interface CallContext { manifest: ExtensionManifest; /** User-approved subsets of manifest.permissions. */ grants: { exec: string[]; network: string[] }; }

type Handler = (host: HostBridge, ctx: CallContext, args: unknown[]) => unknown | Promise<unknown>;
interface HookDef { cap: Capability; summary: string; run: Handler }

const MAX_QUEUE = 200;
const MAX_STORAGE_BYTES = 256 * 1024;
const MAX_EXEC_ARGS = 64;
const MAX_ARG_LEN = 4096;
const MAX_TIMEOUT_MS = 10 * 60_000;
const MAX_UI_NODES = 400;
const MAX_FETCH_BODY = 256 * 1024;
const MAX_FETCH_TEXT = 1024 * 1024;

const bad = (m: string): never => { throw new HookError("invalid", m); };
const needStr = (v: unknown, name: string, max = 500): string => (typeof v === "string" && v.length > 0 && v.length <= max ? v : bad(`${name} must be a non-empty string (max ${max} characters).`));
const needNum = (v: unknown, name: string): number => (typeof v === "number" && Number.isFinite(v) ? v : bad(`${name} must be a finite number.`));

const META_KEYS = new Set(["title", "artist", "album", "albumArtist", "genre", "year", "trackNumber", "composer"]);
export function cleanMetadataPatch(raw: unknown): MetadataFields {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("patch must be an object.");
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!META_KEYS.has(k)) bad(`"${k}" isn't a metadata field you can propose.`);
    if (k === "year" || k === "trackNumber") { const n = needNum(v, k); if (!Number.isInteger(n) || n < 0 || n > 9999) bad(`${k} is out of range.`); out[k] = n; }
    else { const s = needStr(v, k, 300); out[k] = s.replace(/[\u0000-\u001f]/g, " ").trim(); }
  }
  return out as MetadataFields;
}

/** Counts nodes and rejects anything that isn't in the declarative vocabulary. Returns a plain copy (no shared references). */
export function cleanUi(node: unknown, budget = { n: 0 }, depth = 0): UiNode {
  if (++budget.n > MAX_UI_NODES) bad("That interface is too large.");
  if (depth > 8) bad("That interface is nested too deeply.");
  if (!node || typeof node !== "object") return bad("Invalid interface node.");
  const n = node as Record<string, unknown>;
  const text = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : bad("Text expected."));
  switch (n.type) {
    case "text": return { type: "text", text: text(n.text, 2000), tone: ["normal", "muted", "accent", "error"].includes(n.tone as string) ? (n.tone as "normal") : "normal" };
    case "heading": return { type: "heading", text: text(n.text, 200) };
    case "button": return { type: "button", id: needStr(n.id, "button id", 60), label: text(n.label, 80), disabled: n.disabled === true };
    case "input": return { type: "input", id: needStr(n.id, "input id", 60), placeholder: typeof n.placeholder === "string" ? n.placeholder.slice(0, 120) : undefined, value: typeof n.value === "string" ? n.value.slice(0, 500) : undefined };
    case "progress": return { type: "progress", value: Math.min(1, Math.max(0, needNum(n.value, "progress value"))), label: typeof n.label === "string" ? n.label.slice(0, 120) : undefined };
    case "list": {
      if (!Array.isArray(n.items) || n.items.length > 200) return bad("A list holds at most 200 items.");
      return { type: "list", items: (n.items as Record<string, unknown>[]).map((i) => ({ id: typeof i?.id === "string" ? i.id.slice(0, 60) : undefined, title: text(i?.title, 200), subtitle: typeof i?.subtitle === "string" ? i.subtitle.slice(0, 300) : undefined })) };
    }
    case "row": case "column": {
      if (!Array.isArray(n.children) || n.children.length > 50) return bad("Too many child elements.");
      return { type: n.type, children: n.children.map((c) => cleanUi(c, budget, depth + 1)) };
    }
    default: return bad(`Unknown interface element "${String(n.type)}".`);
  }
}

/** `{{track:<id>}}` in an argument becomes that library track's file path — the extension never learns or chooses an arbitrary path. */
export function expandArgs(host: HostBridge, args: unknown): string[] {
  if (!Array.isArray(args) || args.length > MAX_EXEC_ARGS) return bad(`Arguments must be a list of at most ${MAX_EXEC_ARGS} strings.`);
  return args.map((a) => {
    if (typeof a !== "string" || a.length > MAX_ARG_LEN || a.includes("\0")) return bad("Each argument must be a string without NUL characters (max 4096).");
    return a.replace(/\{\{track:([^}]{1,200})\}\}/g, (_m, id: string) => {
      const p = host.library.trackPath(id);
      if (!p) throw new HookError("unavailable", `Track ${id} has no local file.`);
      return p;
    });
  });
}

export function hostAllowed(url: URL, allowed: string[]): boolean {
  if (url.protocol !== "https:") return false;
  const h = url.hostname.toLowerCase();
  return allowed.some((a) => h === a || h.endsWith("." + a));
}

export const HOOKS: Record<string, HookDef> = {
  "playback.getState": { cap: "playback.read", summary: "Current playback state and track.", run: (h) => h.playback.state() },
  "playback.getQueue": { cap: "playback.read", summary: "The up-next queue (up to 200 tracks).", run: (h) => h.playback.queue().slice(0, MAX_QUEUE) },
  "playback.play": { cap: "playback.control", summary: "Resume playback.", run: (h) => h.playback.play() },
  "playback.pause": { cap: "playback.control", summary: "Pause playback.", run: (h) => h.playback.pause() },
  "playback.toggle": { cap: "playback.control", summary: "Play or pause.", run: (h) => h.playback.toggle() },
  "playback.next": { cap: "playback.control", summary: "Next track.", run: (h) => h.playback.next() },
  "playback.previous": { cap: "playback.control", summary: "Previous track.", run: (h) => h.playback.previous() },
  "playback.seek": { cap: "playback.control", summary: "Seek to a position in seconds.", run: (h, _c, a) => { const s = needNum(a[0], "seconds"); h.playback.seek(Math.max(0, s)); } },
  "playback.setVolume": { cap: "playback.control", summary: "Volume from 0 to 1.", run: (h, _c, a) => { h.playback.setVolume(Math.min(1, Math.max(0, needNum(a[0], "volume")))); } },
  "playback.playTrack": { cap: "playback.control", summary: "Play a track that is in the library or queue, by id.", run: (h, _c, a) => { if (!h.playback.playTrack(needStr(a[0], "track id", 200))) throw new HookError("unavailable", "That track isn't in the library or queue."); } },
  "library.getTracks": { cap: "library.read", summary: "Search/list library tracks (metadata only, no paths).", run: (h, _c, a) => h.library.tracks(typeof a[0] === "string" ? a[0].slice(0, 200) : undefined, Math.min(500, typeof a[1] === "number" ? Math.max(1, a[1]) : 100)) },
  "library.getPlaylists": { cap: "library.read", summary: "Library playlists (names and track ids).", run: (h) => h.library.playlists() },
  "metadata.get": { cap: "metadata.read", summary: "Tag fields of one track.", run: (h, _c, a) => h.metadata.get(needStr(a[0], "track id", 200)) },
  "metadata.propose": { cap: "metadata.write", summary: "Offer corrected tags. Opens BlackMusic's own metadata editor pre-filled; nothing is written until the user confirms.", run: async (h, c, a) => h.metadata.propose(needStr(a[0], "track id", 200), cleanMetadataPatch(a[1]), c.manifest.name) },
  "filmstrip.getTracks": { cap: "filmstrip.read", summary: "Tracks shown in the Playground film strip.", run: (h) => h.filmstrip.tracks().slice(0, MAX_QUEUE) },
  "stage.getState": { cap: "stage.read", summary: "Playground stage: audio or video.", run: (h) => h.stage.state() },
  "lyrics.getState": { cap: "lyrics.read", summary: "Whether lyrics exist, how many lines, the current line.", run: (h) => h.lyrics.state() },
  "lyrics.getLines": { cap: "lyrics.read", summary: "The lyric lines of the current track (up to 300), if BlackMusic has them.", run: (h) => { const l = h.lyrics.lines(); return { trackId: l.trackId, lines: l.lines.slice(0, 300).map((x) => x.slice(0, 300)) }; } },
  "ui.setNavigation": { cap: "ui.navigation", summary: "Declarative UI for the navigation area.", run: () => undefined },
  "ui.setContainer": { cap: "ui.container", summary: "Declarative UI for the main container.", run: () => undefined },
  "ui.setFooter": { cap: "ui.footer", summary: "Declarative UI for the footer.", run: () => undefined },
  "ui.notify": { cap: "ui.container", summary: "Show a BlackMusic notification (title + short text).", run: (h, c, a) => h.ui.notify(c.manifest.name, needStr(a[0], "title", 80), typeof a[1] === "string" ? a[1].slice(0, 300) : "") },
  "storage.get": { cap: "storage", summary: "Read a value from this extension's private storage.", run: (h, c, a) => h.storage.get(c.manifest.id, needStr(a[0], "key", 80)) },
  "storage.set": { cap: "storage", summary: "Write a value (256 KB total per extension).", run: (h, c, a) => { const key = needStr(a[0], "key", 80); const v = typeof a[1] === "string" ? a[1] : bad("value must be a string."); if (h.storage.bytesUsed(c.manifest.id) + v.length > MAX_STORAGE_BYTES) throw new HookError("failed", "Extension storage is full (256 KB)."); h.storage.set(c.manifest.id, key, v); } },
  "storage.remove": { cap: "storage", summary: "Delete a stored value.", run: (h, c, a) => h.storage.remove(c.manifest.id, needStr(a[0], "key", 80)) },
  "process.exec": {
    cap: "process.exec", summary: "Run an approved program with an argument list (no shell). Desktop only.",
    run: async (h, c, a) => {
      if (!h.desktop) throw new HookError("unavailable", "Running programs is only available in the desktop app.");
      const program = needStr(a[0], "program", 64);
      if (!c.manifest.permissions.exec?.includes(program)) throw new HookError("denied", `This extension didn't declare "${program}".`);
      if (!c.grants.exec.includes(program)) throw new HookError("denied", `You haven't allowed this extension to run "${program}".`);
      const opts = (a[2] && typeof a[2] === "object" ? a[2] : {}) as { timeoutMs?: unknown };
      const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1000, typeof opts.timeoutMs === "number" ? opts.timeoutMs : 60_000));
      return h.exec(program, expandArgs(h, a[1]), { timeoutMs });
    },
  },
  "network.fetch": {
    cap: "network.http", summary: "HTTPS request to a host the extension declared and you approved.",
    run: async (h, c, a) => {
      let url: URL;
      try { url = new URL(needStr(a[0], "url", 2000)); } catch { return bad("That isn't a valid URL."); }
      if (!hostAllowed(url, c.manifest.permissions.network ?? [])) throw new HookError("denied", `This extension didn't declare ${url.hostname} (https only).`);
      if (!hostAllowed(url, c.grants.network)) throw new HookError("denied", `You haven't allowed this extension to contact ${url.hostname}.`);
      const init = (a[1] && typeof a[1] === "object" ? a[1] : {}) as { method?: unknown; headers?: unknown; body?: unknown };
      const method = typeof init.method === "string" && ["GET", "POST"].includes(init.method.toUpperCase()) ? init.method.toUpperCase() : "GET";
      const headers: Record<string, string> = {};
      if (init.headers && typeof init.headers === "object") for (const [k, v] of Object.entries(init.headers as Record<string, unknown>)) if (typeof v === "string" && /^[A-Za-z0-9-]{1,40}$/.test(k) && !/^(host|cookie|authorization-proxy)$/i.test(k)) headers[k] = v.slice(0, 500);
      const body = typeof init.body === "string" ? init.body.slice(0, MAX_FETCH_BODY) : undefined;
      const r = await h.fetch(url.toString(), { method, headers, body });
      return { ...r, text: r.text.slice(0, MAX_FETCH_TEXT) };
    },
  },
};

/** Event names an extension may subscribe to, and the capability each needs. */
export const EVENTS: Record<string, Capability> = {
  "playback:state": "events.app", "playback:track": "events.app", "library:changed": "events.app", "app:ready": "events.app", "navigation:route": "events.navigation",
};

/** The one entry point. Throws HookError; never returns host objects. */
export async function callHook(host: HostBridge, ctx: CallContext, method: string, args: unknown[]): Promise<unknown> {
  const def = Object.prototype.hasOwnProperty.call(HOOKS, method) ? HOOKS[method] : undefined;
  if (!def) throw new HookError("invalid", `Unknown hook "${method}".`);
  if (!ctx.manifest.capabilities.includes(def.cap)) throw new HookError("denied", `This extension didn't declare the "${def.cap}" capability, which "${method}" needs.`);
  if (!Array.isArray(args) || args.length > 4) throw new HookError("invalid", "Invalid arguments.");
  const out = await def.run(host, ctx, args);
  return out === undefined ? null : JSON.parse(JSON.stringify(out)); // plain copied data only
}

export function canSubscribe(manifest: ExtensionManifest, event: string): boolean {
  const cap = Object.prototype.hasOwnProperty.call(EVENTS, event) ? EVENTS[event] : undefined;
  return cap !== undefined && manifest.capabilities.includes(cap);
}
