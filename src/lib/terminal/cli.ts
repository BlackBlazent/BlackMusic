/**
 * 3.1.0 (Part XIV) — the BlackMusic CLI shown in the Playground terminal's "Commands" session.
 *
 * Pure parsing + documentation here; everything that touches the app goes through `CliHost`, so the command layer is testable on its own
 * and the terminal panel just supplies the real actions. The global-search syntax works unchanged: `play @youtube: lofi`,
 * `play @online-audius: nova`, `search @lastfm: radiohead`. Extensions can add documented commands with `registerCommandDocs`.
 */
export interface CommandDoc {
  name: string;
  usage: string;
  summary: string;
  details?: string;
  examples?: string[];
  /** "builtin" or the extension that contributed it. */
  source: string;
}

export type LineKind = "out" | "err" | "info" | "cmd";
export interface CliLine { kind: LineKind; text: string }

export interface CliHost {
  playSearch(query: string): Promise<string>;
  togglePlay(): void;
  setPlaying(playing: boolean): void;
  next(): void;
  previous(): void;
  setVolume(percent: number): void;
  getVolume(): number;
  nowPlaying(): string;
  queueList(): string[];
  libraryStats(): string[];
  integrations(): string[];
  systemInfo(): Promise<string[]>;
  /** Desktop tool passthrough (argument array — never a shell string). */
  runTool(tool: "ytdlp" | "ffmpeg", args: string[]): Promise<string>;
  whisperModels(): Promise<string[]>;
  clear(): void;
}

const BUILTIN: CommandDoc[] = [
  { name: "help", usage: "help [command]", summary: "List commands, or explain one.", source: "builtin", examples: ["help", "help play"] },
  { name: "play", usage: "play <query>", summary: "Search and play. Uses the global search syntax.", source: "builtin",
    details: "Plain text searches your library first. Start with @ to search a service: @youtube: …, @online-<service>: … (spotify, audius, tidal, amazon, apple, deezer, soundcloud, pandora, yandex, lastfm). The first playable result starts and the rest are queued.",
    examples: ["play blinding lights", "play @youtube: lofi hip hop", "play @online-audius: nova"] },
  { name: "search", usage: "search <query>", summary: "Same as play, but only lists what it finds.", source: "builtin", examples: ["search @lastfm: radiohead"] },
  { name: "pause", usage: "pause", summary: "Pause playback.", source: "builtin" },
  { name: "resume", usage: "resume", summary: "Resume playback.", source: "builtin" },
  { name: "toggle", usage: "toggle", summary: "Play or pause.", source: "builtin" },
  { name: "next", usage: "next", summary: "Skip to the next track.", source: "builtin" },
  { name: "prev", usage: "prev", summary: "Go to the previous track.", source: "builtin" },
  { name: "volume", usage: "volume [0-100]", summary: "Show or set the volume.", source: "builtin", examples: ["volume", "volume 60"] },
  { name: "now", usage: "now", summary: "Show the current track.", source: "builtin" },
  { name: "queue", usage: "queue [list]", summary: "Show the up-next queue.", source: "builtin" },
  { name: "library", usage: "library stats", summary: "Library statistics.", source: "builtin" },
  { name: "integrations", usage: "integrations", summary: "Online services and what each one can do.", source: "builtin" },
  { name: "system", usage: "system info", summary: "App version, platform, installed shells and tools.", source: "builtin" },
  { name: "ytdlp", usage: "ytdlp <args…>", summary: "Run the bundled yt-dlp with these arguments (desktop).", source: "builtin",
    details: "Arguments are passed as a list — not through a shell — so quoting characters have no special meaning. Respect each service's terms; BlackMusic does not bypass DRM or sign-in.", examples: ["ytdlp --version", "ytdlp --flat-playlist -J <url>"] },
  { name: "ffmpeg", usage: "ffmpeg <args…>", summary: "Run the bundled FFmpeg with these arguments (desktop).", source: "builtin", examples: ["ffmpeg -version"] },
  { name: "whisper", usage: "whisper models", summary: "List speech-to-text models and which are installed.", source: "builtin" },
  { name: "ai", usage: "ai <action>", summary: "AI tools (artwork, tags, lyrics) — not available in this build.", source: "builtin" },
  { name: "clear", usage: "clear", summary: "Clear this screen.", source: "builtin" },
];

const extensionDocs = new Map<string, CommandDoc[]>();
/** Extensions (RavenSyntha) document their commands here; they appear in `help` and the Commands tab. */
export function registerCommandDocs(source: string, docs: Omit<CommandDoc, "source">[]): void {
  extensionDocs.set(source, docs.map((d) => ({ ...d, source })));
}
export function unregisterCommandDocs(source: string): void {
  extensionDocs.delete(source);
}
export const allCommandDocs = (): CommandDoc[] => [...BUILTIN, ...[...extensionDocs.values()].flat()];

/** Splits a line into arguments; "double" and 'single' quotes group words, a backslash escapes the next character. */
export function parseLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length && quote !== "'") { cur += line[++i]; started = true; continue; }
    if (quote) { if (c === quote) quote = null; else cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; started = true; continue; }
    if (/\s/.test(c)) { if (started) { out.push(cur); cur = ""; started = false; } continue; }
    cur += c; started = true;
  }
  if (started) out.push(cur);
  return out;
}

export const completions = (prefix: string): string[] => allCommandDocs().map((d) => d.name).filter((n) => n.startsWith(prefix.toLowerCase()));

/** Edit distance, for "did you mean". Small inputs only. */
function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
export const suggest = (name: string): string[] => {
  const n = name.toLowerCase();
  return allCommandDocs().map((d) => d.name).filter((c) => c.startsWith(n) || distance(c, n) <= 2);
};

const ok = (...t: string[]): CliLine[] => t.map((text) => ({ kind: "out", text }));
const err = (text: string): CliLine[] => [{ kind: "err", text }];

function helpFor(name?: string): CliLine[] {
  const docs = allCommandDocs();
  if (!name) {
    const width = Math.max(...docs.map((d) => d.usage.length)) + 2;
    return [{ kind: "info", text: "Available commands:" }, ...docs.map((d) => ({ kind: "out" as const, text: `  ${d.usage.padEnd(width)}${d.summary}${d.source !== "builtin" ? `  [${d.source}]` : ""}` })), { kind: "info", text: "Type 'help <command>' for details." }];
  }
  const d = docs.find((x) => x.name === name.toLowerCase());
  if (!d) return err(`No such command: ${name}. Type 'help' to list commands.`);
  return [
    { kind: "info", text: d.usage }, { kind: "out", text: d.summary },
    ...(d.details ? [{ kind: "out" as const, text: d.details }] : []),
    ...(d.examples?.length ? [{ kind: "info" as const, text: "Examples:" }, ...d.examples.map((e) => ({ kind: "out" as const, text: `  ${e}` }))] : []),
  ];
}

/** Runs one command line. Never throws — failures come back as `err` lines. */
export async function runCli(line: string, host: CliHost): Promise<CliLine[]> {
  const args = parseLine(line.trim());
  if (args.length === 0) return [];
  const [cmd, ...rest] = args;
  const name = cmd.toLowerCase();
  try {
    switch (name) {
      case "help": case "?": return helpFor(rest[0]);
      case "clear": case "cls": host.clear(); return [];
      case "play": case "search": {
        const q = rest.join(" ").trim();
        if (!q) return err(`Usage: ${name} <query>   (try: ${name} @youtube: lofi)`);
        return ok(await host.playSearch(name === "search" ? `\u0000list:${q}` : q));
      }
      case "pause": host.setPlaying(false); return ok("Paused.");
      case "resume": host.setPlaying(true); return ok("Playing.");
      case "toggle": host.togglePlay(); return ok("Toggled.");
      case "next": host.next(); return ok("Next track.");
      case "prev": case "previous": host.previous(); return ok("Previous track.");
      case "now": return ok(host.nowPlaying());
      case "volume": {
        if (rest.length === 0) return ok(`Volume ${host.getVolume()}%`);
        const n = Number(rest[0]);
        if (!Number.isFinite(n) || n < 0 || n > 100) return err("Volume must be a number from 0 to 100.");
        host.setVolume(n); return ok(`Volume ${Math.round(n)}%`);
      }
      case "queue": { const q = host.queueList(); return q.length ? ok(...q) : ok("The queue is empty."); }
      case "library": return rest[0] === "stats" || rest.length === 0 ? ok(...host.libraryStats()) : err("Usage: library stats");
      case "integrations": return ok(...host.integrations());
      case "system": return ok(...(await host.systemInfo()));
      case "whisper": return rest[0] === "models" || rest.length === 0 ? ok(...(await host.whisperModels())) : err("Usage: whisper models");
      case "ytdlp": case "ffmpeg": {
        if (rest.length === 0) return err(`Usage: ${name} <args…>   (try: ${name} ${name === "ytdlp" ? "--version" : "-version"})`);
        const out = (await host.runTool(name, rest)).trimEnd();
        return out ? ok(...out.split("\n")) : ok("(no output)");
      }
      case "ai": return err("AI tools (artwork, tags, lyrics) aren't available in this build.");
      default: {
        const hits = suggest(name);
        return err(`Unknown command: ${cmd}.${hits.length ? ` Did you mean: ${hits.slice(0, 4).join(", ")}?` : ""} Type 'help'.`);
      }
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}
