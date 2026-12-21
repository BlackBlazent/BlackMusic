import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { usePlayback } from "@/app/context/PlaybackContext";
import { useLibrary } from "@/app/context/LibraryContext";
import { BmIcon } from "@/app/components/BmIcon";
import { useExtensions } from "@/app/context/ExtensionsContext";
import { APP_VERSION } from "@/lib/appVersion";
import { ADAPTERS, describeAdapter } from "@/lib/services/sourceResolution";
import { parseSearchQuery } from "@/pages/search/parseSearchQuery";
import { runSearch } from "@/pages/search/searchProviders";
import { ytdlp } from "@/lib/tools/ytdlpRunner";
import { ffmpegRun } from "@/lib/ffmpeg";
import { listModels } from "@/lib/whisper";
import { allCommandDocs, completions, parseLine, runCli, type CliHost, type CliLine } from "@/lib/terminal/cli";
import { killShell, listDir, listenTerminal, listRoots, listShells, listTools, spawnShell, terminalSupported, writeShell, type DirListing, type RootInfo, type ShellInfo, type ToolInfo } from "@/lib/terminal/terminalApi";
import { useFolders } from "@/app/context/FoldersContext";
import { FolderIcon } from "@/app/layout/icons";
import "./TerminalPanel.css";

const MAX_LINES = 4000;
type MainTab = "commands" | "outputs" | "files" | "extensions" | "session";

interface Line extends CliLine { t: number; session: string }
interface Session { key: string; title: string; kind: "cli" | "proc"; procId?: number; ended?: boolean; lines: Line[]; partial?: string }

const cliBanner = (): Line[] => [
  { kind: "info", text: `BlackMusic CLI v${APP_VERSION}`, t: Date.now(), session: "bm" },
  { kind: "out", text: "Type 'help' to see available commands.", t: Date.now(), session: "bm" },
];

/**
 * 3.1.0 (Part XIV) — the Playground terminal. Desktop only. Tabs: Commands/Guides · Outputs · Files · Extensions · terminal sessions.
 * Sessions are the BlackMusic CLI plus real shells found on this computer (PowerShell, cmd, bash, python …). Output streams in from
 * background threads, so the UI never blocks; closing a tab (or the app) ends its process.
 */
export function TerminalPanel({ onClose, height, onSessionsChange }: { onClose: () => void; height: number; onSessionsChange?: (n: number) => void }) {
  const playback = usePlayback();
  const { manager } = useExtensions();
  const { tracks } = useLibrary();
  const [sessions, setSessions] = useState<Session[]>(() => [{ key: "bm", title: "BlackMusic", kind: "cli", lines: cliBanner() }]);
  const [tab, setTab] = useState<MainTab>("session");
  const [activeKey, setActiveKey] = useState("bm");
  const [splitKey, setSplitKey] = useState<string | null>(null);
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [menu, setMenu] = useState<"add" | "more" | null>(null);
  const [maximized, setMaximized] = useState(false);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  useEffect(() => onSessionsChange?.(sessions.length), [sessions.length, onSessionsChange]);

  // Installed shells / tools (one quick, read-only probe).
  useEffect(() => {
    if (!terminalSupported()) return;
    void listShells().then(setShells).catch(() => setShells([]));
    void listTools().then(setTools).catch(() => setTools([]));
  }, []);

  const append = useCallback((key: string, kind: CliLine["kind"], text: string) => {
    setSessions((prev) => prev.map((s) => (s.key === key ? { ...s, lines: [...s.lines, { kind, text, t: Date.now(), session: s.title }].slice(-MAX_LINES) } : s)));
  }, []);

  // Process output → lines (chunks can end mid-line; the remainder is held until its newline arrives).
  useEffect(() => {
    let off: (() => void) | undefined;
    let disposed = false;
    void listenTerminal(
      (e) => setSessions((prev) => prev.map((s) => {
        if (s.procId !== e.id) return s;
        const text = (s.partial ?? "") + e.data.replace(/\r\n?/g, "\n");
        const parts = text.split("\n");
        const rest = parts.pop() ?? "";
        const fresh: Line[] = parts.map((p) => ({ kind: e.stream === "stderr" ? "err" : "out", text: p, t: Date.now(), session: s.title }));
        return { ...s, partial: rest, lines: [...s.lines, ...fresh].slice(-MAX_LINES) };
      })),
      (e) => setSessions((prev) => prev.map((s) => (s.procId === e.id
        ? { ...s, ended: true, partial: "", lines: [...s.lines, ...(s.partial ? [{ kind: "out" as const, text: s.partial, t: Date.now(), session: s.title }] : []), { kind: "info" as const, text: e.code === null ? "[process ended]" : `[process exited with code ${e.code}]`, t: Date.now(), session: s.title }] }
        : s))),
    ).then((u) => { if (disposed) u(); else off = u; });
    return () => { disposed = true; off?.(); };
  }, []);

  // Kill every process this panel started when it unmounts (tab closed, route changed).
  useEffect(() => () => { for (const s of sessionsRef.current) if (s.procId !== undefined && !s.ended) void killShell(s.procId).catch(() => undefined); }, []);

  const addShell = async (shell: ShellInfo) => {
    setMenu(null);
    try {
      const procId = await spawnShell(shell.id);
      const key = `p${procId}`;
      setSessions((prev) => [...prev, { key, title: shell.name, kind: "proc", procId, lines: [{ kind: "info", text: `${shell.name} — ${shell.path}`, t: Date.now(), session: shell.name }] }]);
      setActiveKey(key); setTab("session");
    } catch (e) {
      append(activeKey, "err", e instanceof Error ? e.message : String(e));
    }
  };

  const closeSession = async (key: string) => {
    const s = sessions.find((x) => x.key === key);
    if (!s || s.kind === "cli") return;
    if (s.procId !== undefined && !s.ended) await killShell(s.procId).catch(() => undefined);
    setSessions((prev) => prev.filter((x) => x.key !== key));
    if (activeKey === key) setActiveKey("bm");
    if (splitKey === key) setSplitKey(null);
  };

  const clearSession = (key: string) => setSessions((prev) => prev.map((s) => (s.key === key ? { ...s, lines: [], partial: "" } : s)));

  // ---- the BlackMusic CLI's access to the app ------------------------------------------------------------------------------------
  const host: CliHost = useMemo(() => ({
    async playSearch(q) {
      const listOnly = q.startsWith("\u0000list:");
      const query = listOnly ? q.slice(6) : q;
      const parsed = parseSearchQuery(query);
      const local = parsed.scope === "all" || parsed.scope === "music";
      const needle = parsed.term.toLowerCase();
      const found = local
        ? tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(needle)).slice(0, 25)
        : (await runSearch(parsed)).tracks.slice(0, 25);
      if (found.length === 0) return `Nothing found for "${parsed.term}".`;
      if (listOnly) return found.slice(0, 10).map((t, i) => `${i + 1}. ${t.title} — ${t.artist}`).join("\n");
      playback.playTrack(found[0], found);
      return `Playing: ${found[0].title} — ${found[0].artist}${found.length > 1 ? `  (+${found.length - 1} queued)` : ""}`;
    },
    togglePlay: () => playback.togglePlay(),
    setPlaying: (p) => { if (p !== playback.isPlaying) playback.togglePlay(); },
    next: () => playback.next(),
    previous: () => playback.previous(),
    setVolume: (n) => playback.setVolume(n / 100),
    getVolume: () => Math.round(playback.volume * 100),
    nowPlaying: () => (playback.currentTrack ? `${playback.isPlaying ? "▶" : "⏸"} ${playback.currentTrack.title} — ${playback.currentTrack.artist}` : "Nothing is playing."),
    queueList: () => playback.queue.slice(0, 30).map((t, i) => `${t.id === playback.currentTrack?.id ? "▶" : " "} ${String(i + 1).padStart(2)}. ${t.title} — ${t.artist}`),
    libraryStats: () => {
      const artists = new Set(tracks.map((t) => t.artist)).size;
      const albums = new Set(tracks.map((t) => t.album)).size;
      const secs = tracks.reduce((a, t) => a + (t.duration || 0), 0);
      return [`Tracks:  ${tracks.length}`, `Artists: ${artists}`, `Albums:  ${albums}`, `Length:  ${Math.floor(secs / 3600)} h ${Math.floor((secs % 3600) / 60)} min`];
    },
    integrations: () => Object.values(ADAPTERS).map(describeAdapter),
    systemInfo: async () => [
      `BlackMusic ${APP_VERSION}`,
      `Platform: ${typeof navigator !== "undefined" ? navigator.platform : "unknown"}`,
      `Shells: ${shells.map((s) => s.name).join(", ") || "none found"}`,
      ...tools.map((t) => `${t.name}: ${t.version ?? "installed"}`),
    ],
    runTool: async (tool, args) => {
      if (tool === "ytdlp") return ytdlp(args);
      const r = await ffmpegRun(args);
      return `${r.stderr}${r.code === 0 ? "" : `\n[exit ${r.code}]`}`; // ffmpeg writes its banner/progress to stderr
    },
    whisperModels: async () => (await listModels()).map((m) => `${m.installed ? "✓" : "·"} ${m.id}  (${m.approxMb} MB${m.bundled ? ", bundled" : ""})`),
    clear: () => clearSession("bm"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [playback, tracks, shells, tools]);

  const submit = async (s: Session, line: string) => {
    if (s.kind === "cli") {
      append(s.key, "cmd", `bm> ${line}`);
      // A command contributed by a running extension (documented in its manifest) runs inside that extension's sandbox.
      const [first, ...rest] = parseLine(line.trim());
      if (first && manager.hasCommand(first.toLowerCase())) {
        try { for (const out of await manager.runCommand(first.toLowerCase(), rest)) for (const row of out.split("\n")) append(s.key, "out", row); }
        catch (e) { append(s.key, "err", e instanceof Error ? e.message : String(e)); }
        return;
      }
      for (const l of await runCli(line, host)) for (const row of l.text.split("\n")) append(s.key, l.kind, row);
    } else if (s.procId !== undefined && !s.ended) {
      append(s.key, "cmd", `> ${line}`);
      try { await writeShell(s.procId, line + "\n"); } catch (e) { append(s.key, "err", e instanceof Error ? e.message : String(e)); }
    }
  };

  const fillInput = (text: string) => {
    window.dispatchEvent(new CustomEvent("bm-terminal-fill", { detail: text }));
    setTab("session");
  };

  if (!terminalSupported()) return null;
  const active = sessions.find((s) => s.key === activeKey) ?? sessions[0];
  const second = splitKey ? sessions.find((s) => s.key === splitKey) : undefined;
  const allLines = sessions.flatMap((s) => s.lines).sort((a, b) => a.t - b.t);

  return (
    <section className="tp" data-maximized={maximized} style={{ height: maximized ? "70vh" : height }} aria-label="Terminal">
      <header className="tp__head">
        <span className="tp__title"><strong>Terminal</strong><i className="tp__dot" data-live={sessions.some((s) => s.kind === "proc" && !s.ended)} /></span>
        <div className="tp__tabs" role="tablist">
          {(["commands", "outputs", "files", "extensions"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className="tp__tab" onClick={() => setTab(t)}>{t === "commands" ? "Commands" : t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          <span className="tp__sep" aria-hidden="true" />
          {sessions.map((s) => (
            <span key={s.key} className="tp__tab-wrap">
              <button type="button" role="tab" aria-selected={tab === "session" && activeKey === s.key} className="tp__tab tp__tab--session" onClick={() => { setActiveKey(s.key); setTab("session"); }}>
                {s.kind === "cli" ? "bm" : s.title}{s.ended ? " (ended)" : ""}
              </button>
              {s.kind === "proc" && <button type="button" className="tp__x" aria-label={`Close ${s.title}`} onClick={() => void closeSession(s.key)}><BmIcon name="close" size={10} /></button>}
            </span>
          ))}
        </div>
        <div className="tp__actions">
          <div className="tp__menu-wrap">
            <button type="button" title="New terminal" aria-label="New terminal" aria-haspopup="menu" onClick={() => setMenu(menu === "add" ? null : "add")}>+</button>
            {menu === "add" && (
              <div className="tp__menu" role="menu">
                {shells.length === 0 && <span className="tp__menu-empty">No shells found.</span>}
                {shells.map((s) => <button key={s.id} type="button" role="menuitem" onClick={() => void addShell(s)}>{s.name}<small>{s.kind === "runtime" ? "REPL" : "shell"}</small></button>)}
              </div>
            )}
          </div>
          <button type="button" title="Split terminal" aria-label="Split terminal" data-active={Boolean(splitKey)} onClick={() => setSplitKey(splitKey ? null : (sessions.find((s) => s.key !== activeKey)?.key ?? null))}>▥</button>
          <button type="button" title="Kill this terminal" aria-label="Kill this terminal" disabled={active.kind === "cli"} onClick={() => void closeSession(active.key)}><BmIcon name="close" size={12} /></button>
          <button type="button" title={maximized ? "Restore panel size" : "Maximize panel"} aria-label="Maximize panel" data-active={maximized} onClick={() => setMaximized((v) => !v)}>⤢</button>
          <div className="tp__menu-wrap">
            <button type="button" title="More" aria-label="More" aria-haspopup="menu" onClick={() => setMenu(menu === "more" ? null : "more")}>⋯</button>
            {menu === "more" && (
              <div className="tp__menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { clearSession(active.key); setMenu(null); }}>Clear this terminal</button>
                <button type="button" role="menuitem" onClick={() => { for (const s of sessions) clearSession(s.key); setMenu(null); }}>Clear all outputs</button>
                <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(active.lines.map((l) => l.text).join("\n")); setMenu(null); }}>Copy output</button>
              </div>
            )}
          </div>
          <button type="button" className="tp__close" title="Close terminal" aria-label="Close terminal" onClick={onClose}><BmIcon name="close" size={14} /></button>
        </div>
      </header>

      <div className="tp__body">
        {tab === "session" && (
          <div className="tp__panes" data-split={Boolean(second)}>
            <SessionView session={active} onSubmit={(l) => void submit(active, l)} focusable />
            {second && <SessionView session={second} onSubmit={(l) => void submit(second, l)} />}
          </div>
        )}
        {tab === "commands" && <CommandsTab onFill={fillInput} onRun={(c) => { setActiveKey("bm"); setTab("session"); void submit(sessions[0], c); }} />}
        {tab === "outputs" && <OutputsTab lines={allLines} />}
        {tab === "files" && <FilesTab onPick={(p) => fillInput(p.includes(" ") ? `"${p}"` : p)} />}
        {tab === "extensions" && <ExtensionsTab tools={tools} shells={shells} />}
      </div>
    </section>
  );
}

function SessionView({ session, onSubmit, focusable }: { session: Session; onSubmit: (line: string) => void; focusable?: boolean }) {
  const [value, setValue] = useState("");
  const history = useRef<string[]>([]);
  const cursor = useRef(-1);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [session.lines.length, session.partial]);

  useEffect(() => {
    if (!focusable) return;
    const on = (e: Event) => { setValue((v) => (v ? `${v} ` : "") + String((e as CustomEvent).detail)); input.current?.focus(); };
    window.addEventListener("bm-terminal-fill", on);
    return () => window.removeEventListener("bm-terminal-fill", on);
  }, [focusable]);

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      const line = value;
      if (line.trim()) { history.current.push(line); cursor.current = history.current.length; }
      setValue("");
      onSubmit(line);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cursor.current = Math.max(0, cursor.current - 1);
      setValue(history.current[cursor.current] ?? "");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      cursor.current = Math.min(history.current.length, cursor.current + 1);
      setValue(history.current[cursor.current] ?? "");
    } else if (e.key === "Tab" && session.kind === "cli") {
      e.preventDefault();
      const hit = completions(value.trim());
      if (hit.length === 1) setValue(hit[0] + " ");
    }
  };

  return (
    <div className="tp__session" onClick={() => input.current?.focus()}>
      <div className="tp__scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }} role="log" aria-live="off">
        {session.lines.map((l, i) => <div key={i} className={`tp__line tp__line--${l.kind}`}>{l.text || "\u00a0"}</div>)}
        {session.partial ? <div className="tp__line tp__line--out">{session.partial}</div> : null}
      </div>
      <div className="tp__prompt">
        <span className="tp__ps">{session.kind === "cli" ? "bm>" : ">"}</span>
        <input ref={input} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKey} disabled={session.ended} spellCheck={false} autoComplete="off" autoCapitalize="off" aria-label={`${session.title} input`} placeholder={session.ended ? "This terminal has ended" : ""} />
      </div>
    </div>
  );
}

function CommandsTab({ onFill, onRun }: { onFill: (t: string) => void; onRun: (c: string) => void }) {
  const [filter, setFilter] = useState("");
  const docs = allCommandDocs().filter((d) => `${d.name} ${d.summary}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="tp__page">
      <input className="tp__filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter commands…" aria-label="Filter commands" />
      {docs.map((d) => (
        <article key={`${d.source}:${d.name}`} className="tp__doc">
          <header><code>{d.usage}</code>{d.source !== "builtin" && <small>{d.source}</small>}</header>
          <p>{d.summary}</p>
          {d.details && <p className="tp__muted">{d.details}</p>}
          {d.examples?.map((ex) => (
            <div key={ex} className="tp__example"><code>{ex}</code><button type="button" onClick={() => onFill(ex)}>Insert</button><button type="button" onClick={() => onRun(ex)}>Run</button></div>
          ))}
        </article>
      ))}
      {docs.length === 0 && <p className="tp__muted">No command matches “{filter}”.</p>}
    </div>
  );
}

function OutputsTab({ lines }: { lines: Line[] }) {
  return (
    <div className="tp__page tp__page--mono">
      {lines.length === 0 && <p className="tp__muted">Nothing has been printed yet.</p>}
      {lines.slice(-1500).map((l, i) => <div key={i} className={`tp__line tp__line--${l.kind}`}><small>{l.session}</small> {l.text}</div>)}
    </div>
  );
}

const FileGlyph = () => (
  <svg className="tp__file-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" />
  </svg>
);
const UpGlyph = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
);

const sizeLabel = (n: number | null) => (n === null ? "" : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);
const dirName = (p: string) => p.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, "");

/**
 * The Files tab browses the REAL computer — every drive/mount, the home folder and its usual folders, plus the folders your music was
 * imported from — through the `terminal_list_dir` command (plain OS directory listing). It is deliberately not tied to Tauri's file-system
 * plugin scope, which only covers BlackMusic's own folders. Clicking a file inserts its path into the active terminal.
 */
function FilesTab({ onPick }: { onPick: (path: string) => void }) {
  const { folders } = useFolders();
  const { currentTrack } = usePlayback();
  const [listing, setListing] = useState<DirListing | null>(null);
  const [roots, setRoots] = useState<RootInfo[] | null>(null); // non-null = showing the drives / roots list
  const [shortcuts, setShortcuts] = useState<{ label: string; path: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (path: string | null) => {
    try {
      setListing(await listDir(path));
      setRoots(null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void open(null); // home folder
    void (async () => {
      try {
        const api = await import("@tauri-apps/api/path");
        const found = await Promise.all([
          ["Home", api.homeDir()], ["Desktop", api.desktopDir()], ["Documents", api.documentDir()], ["Downloads", api.downloadDir()], ["Music", api.audioDir()],
        ].map(async ([label, p]) => ({ label: label as string, path: await (p as Promise<string>).catch(() => "") })));
        setShortcuts(found.filter((x) => x.path));
      } catch { /* shortcuts are a convenience only */ }
    })();
  }, [open]);

  const showRoots = async () => {
    try { setRoots(await listRoots()); setError(null); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const sep = (p: string) => (p.includes("\\") ? "\\" : "/");
  const join = (base: string, name: string) => `${base}${/[\\/]$/.test(base) ? "" : sep(base)}${name}`;
  const nowFolder = currentTrack?.path && !/^https?:/i.test(currentTrack.path) ? dirName(currentTrack.path) : "";

  return (
    <div className="tp__page">
      <div className="tp__chips" role="group" aria-label="Places">
        {shortcuts.map((s) => <button key={s.label} type="button" onClick={() => void open(s.path)}>{s.label}</button>)}
        <button type="button" onClick={() => void showRoots()}>Drives</button>
        {nowFolder && <button type="button" onClick={() => void open(nowFolder)} title={nowFolder}>Now playing’s folder</button>}
      </div>
      {folders.length > 0 && (
        <div className="tp__chips" role="group" aria-label="Music folders you imported">
          <small>Imported from:</small>
          {folders.map((f) => <button key={f} type="button" onClick={() => void open(f)} title={f}>{f.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || f}</button>)}
        </div>
      )}
      <div className="tp__crumb">
        <button type="button" onClick={() => (listing?.parent ? void open(listing.parent) : void showRoots())} disabled={!listing && !roots}><UpGlyph /> Up</button>
        <code>{roots ? "This computer" : listing?.path ?? ""}</code>
      </div>
      {error && <p className="tp__err">{error}</p>}
      {roots ? roots.map((r) => (
        <button key={r.path} type="button" className="tp__file" onClick={() => void open(r.path)} title={r.path}><FolderIcon className="tp__file-icon" width={16} height={16} /> {r.name}</button>
      )) : listing?.entries.map((e) => (
        <button key={e.name} type="button" className="tp__file" onClick={() => (e.is_dir ? void open(join(listing.path, e.name)) : onPick(join(listing.path, e.name)))} title={e.is_dir ? "Open folder" : "Insert path into the terminal"}>
          {e.is_dir ? <FolderIcon className="tp__file-icon" width={16} height={16} /> : <FileGlyph />} {e.name}
          {!e.is_dir && e.size !== null && <small className="tp__file-size">{sizeLabel(e.size)}</small>}
        </button>
      ))}
      {listing?.truncated && <p className="tp__hint">Showing the first entries only — this folder is very large.</p>}
      {listing && listing.entries.length === 0 && !roots && <p className="tp__hint">This folder is empty.</p>}
    </div>
  );
}

function ExtensionsTab({ tools, shells }: { tools: ToolInfo[]; shells: ShellInfo[] }) {
  const { items, manager } = useExtensions();
  // 3.1.0: command-line extensions are shown HERE, with their commands — the Playground only shows extensions that have an interface.
  const cliExtensions = items.filter((e) => e.manifest.entryModes.includes("cli") || (e.manifest.cli?.commands.length ?? 0) > 0);
  const statusText = (s: string) => (s === "active" ? "Running" : s === "activating" ? "Starting…" : s === "disabled" ? "Turned off" : s === "error" ? "Error" : "Stopped");
  return (
    <div className="tp__page">
      <h4>Command-line extensions</h4>
      {cliExtensions.length === 0 ? (
        <p className="tp__muted">No command-line extension is installed. Install one from the Playground (＋) or Settings → Plug-ins &amp; Tools — its commands will be listed here.</p>
      ) : cliExtensions.map((e) => {
        const cmds = e.manifest.cli?.commands ?? [];
        return (
          <div key={e.manifest.id} className="tp__ext" data-status={e.status}>
            <div className="tp__ext-head">
              <strong>{e.manifest.name}</strong>
              <small>v{e.manifest.version} · {e.manifest.author}</small>
              <span className="tp__ext-status" data-status={e.status}>{statusText(e.status)}</span>
              {e.status === "active"
                ? <button type="button" className="tp__chip" onClick={() => void manager.deactivate(e.manifest.id, "Stopped by you")}>Stop</button>
                : e.status !== "disabled" && e.kind === "package" && <button type="button" className="tp__chip" onClick={() => void manager.activate(e.manifest.id)}>Start</button>}
            </div>
            {e.manifest.description && <p className="tp__muted">{e.manifest.description}</p>}
            {e.error && <p className="tp__err">{e.error}</p>}
            {cmds.length === 0 ? <p className="tp__muted">This extension doesn't declare any commands.</p> : cmds.map((c) => (
              <div key={c.name} className="tp__cmd">
                <code>{c.usage}</code><span>{c.summary}</span>
                {c.details && <small>{c.details}</small>}
                {c.examples?.map((x) => <code key={x} className="tp__cmd-example">{x}</code>)}
              </div>
            ))}
          </div>
        );
      })}
      <h4>Installed on this computer</h4>
      {shells.map((s) => <div key={s.id} className="tp__row"><strong>{s.name}</strong><code>{s.path}</code></div>)}
      {tools.map((t) => <div key={t.id} className="tp__row"><strong>{t.name}</strong><span>{t.version ?? "installed"}</span><code>{t.path}</code></div>)}
    </div>
  );
}
