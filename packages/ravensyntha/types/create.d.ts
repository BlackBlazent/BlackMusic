// RavenSyntha — the `create` API available inside a BlackMusic extension's sandbox. Every call is checked against the capabilities your
// manifest declares (and, for programs / hosts, what the user approved). Calls you didn't declare reject with code "denied".
// `pnpm ravensyntha:sync` fails if this file stops covering a hook that BlackMusic actually implements.

interface TrackInfo { id: string; title: string; artist: string; album: string; duration: number; source: "local" | "online"; provider?: string; hasArtwork: boolean }
interface PlaybackState { isPlaying: boolean; position: number; duration: number; volume: number; shuffle: boolean; repeat: "off" | "queue" | "track"; track: TrackInfo | null }
interface MetadataFields { title?: string; artist?: string; album?: string; albumArtist?: string; genre?: string; year?: number; trackNumber?: number; composer?: string }
interface ExecResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }
interface FetchResult { status: number; ok: boolean; text: string }
type UiNode =
  | { type: "text"; text: string; tone?: "normal" | "muted" | "accent" | "error" }
  | { type: "heading"; text: string }
  | { type: "button"; id: string; label: string; disabled?: boolean }
  | { type: "input"; id: string; placeholder?: string; value?: string }
  | { type: "progress"; value: number; label?: string }
  | { type: "list"; items: { id?: string; title: string; subtitle?: string }[] }
  | { type: "row"; children: UiNode[] }
  | { type: "column"; children: UiNode[] };

declare const create: {
  readonly manifest: { readonly id: string; readonly name: string; readonly version: string };
  playback: {
    getState(): Promise<PlaybackState>; getQueue(): Promise<TrackInfo[]>;                                   // playback.read
    play(): Promise<null>; pause(): Promise<null>; toggle(): Promise<null>; next(): Promise<null>; previous(): Promise<null>;  // playback.control
    seek(seconds: number): Promise<null>; setVolume(volume: number): Promise<null>; playTrack(trackId: string): Promise<null>;
  };
  library: { getTracks(query?: string, limit?: number): Promise<TrackInfo[]>; getPlaylists(): Promise<{ id: string; name: string; trackIds: string[] }[]> }; // library.read
  metadata: { get(trackId: string): Promise<(MetadataFields & { id: string }) | null>; propose(trackId: string, patch: MetadataFields): Promise<"opened" | "unavailable"> }; // metadata.read / metadata.write (opens the editor; the user confirms)
  filmstrip: { getTracks(): Promise<TrackInfo[]> };                                                          // filmstrip.read
  stage: { getState(): Promise<{ mode: "audio" | "video"; hasArtwork: boolean }> };                         // stage.read
  lyrics: { getState(): Promise<{ available: boolean; lineCount: number; currentLine?: string }>; getLines(): Promise<{ trackId: string | null; lines: string[] }> }; // lyrics.read
  storage: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<null>; remove(key: string): Promise<null> }; // storage (256 KB)
  process: { exec(program: string, args: string[], options?: { timeoutMs?: number }): Promise<ExecResult> };  // process.exec — args may contain {{track:<id>}}
  network: { fetch(url: string, init?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<FetchResult> }; // network.http — https only
  notify(title: string, body?: string): Promise<null>;                                                        // ui.container
  config: { get(): Promise<Record<string, string | number | boolean>> };                                       // your manifest.configuration values (set by the user in Settings)
  ui: { setNavigation(tree: UiNode | null): Promise<null>; setContainer(tree: UiNode | null): Promise<null>; setFooter(tree: UiNode | null): Promise<null>; onAction(id: string, handler: (value?: string) => void): void };
  events: { on(event: "playback:state" | "playback:track" | "library:changed" | "app:ready" | "navigation:route", handler: (payload: any) => void): Promise<null> };
  cli: { onCommand(name: string, handler: (args: string[]) => string[] | Promise<string[]>): void };          // declare the command in manifest.cli.commands
  lifecycle: { onActivate(handler: () => void | Promise<void>): void; onDeactivate(handler: () => void | Promise<void>): void };
};
