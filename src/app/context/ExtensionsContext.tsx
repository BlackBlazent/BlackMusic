import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Track } from "@/lib/types";
import { usePlayback } from "./PlaybackContext";
import { useLibrary } from "./LibraryContext";
import { usePlaylists } from "./PlaylistsContext";
import { useNotifications } from "./NotificationsContext";
import { usePlayerUi } from "./PlayerUiContext";
import { useLyrics } from "@/app/features/lyrics/context/LyricsContext";
import { EditMetadataModal, type MetadataProposal } from "@/app/components/EditMetadataModal";
import { ExtensionManager } from "@/lib/ravensyntha/manager";
import { getFilmstripTracks } from "@/lib/ravensyntha/filmstripStore";
import type { HostBridge, MetadataFields, TrackInfo } from "@/lib/ravensyntha/hooks";
import { serviceFetch } from "@/lib/services/serviceFetch";
import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";

const isLocalPath = (p: string) => Boolean(p) && !/^https?:\/\//i.test(p);

export function toTrackInfo(t: Track): TrackInfo {
  const online = Boolean(t.provider) || !isLocalPath(t.path);
  return { id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, source: online ? "online" : "local", provider: t.provider, hasArtwork: Boolean(t.artworkUrl) };
}

interface ExtensionsContextValue { manager: ExtensionManager }
const Ctx = createContext<ExtensionsContextValue | null>(null);

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke: inv } = await import("@tauri-apps/api/core");
  return inv<T>(cmd, args);
}

/**
 * 3.1.0 (Part VIII) — owns the RavenSyntha manager and gives it the HostBridge: copied-out views of playback, library, playlists, lyrics
 * and the film strip, plus the few actions extensions are allowed to request. The bridge reads the LATEST context values through a ref, so
 * the manager is created once and never re-created on re-render.
 */
export function ExtensionsProvider({ children }: { children: ReactNode }) {
  const playback = usePlayback();
  const { tracks, updateTrack } = useLibrary();
  const { playlists } = usePlaylists();
  const { push } = useNotifications();
  const lyrics = useLyrics();
  const ui = usePlayerUi();
  const [proposal, setProposal] = useState<{ track: Track; data: MetadataProposal } | null>(null);

  const live = useRef({ playback, tracks, playlists, push, lyrics, ui, updateTrack });
  live.current = { playback, tracks, playlists, push, lyrics, ui, updateTrack };

  const managerRef = useRef<ExtensionManager | null>(null);
  if (!managerRef.current) {
    const bridge = (): HostBridge => {
      const L = live.current;
      const findTrack = (id: string) => L.tracks.find((t) => t.id === id) ?? L.playback.queue.find((t) => t.id === id) ?? null;
      const desktop = isTauri() && !isMobileOs();
      return {
        desktop,
        playback: {
          state: () => ({ isPlaying: L.playback.isPlaying, position: L.playback.position, duration: L.playback.duration, volume: L.playback.volume, shuffle: L.playback.shuffle, repeat: L.playback.repeatMode, track: L.playback.currentTrack ? toTrackInfo(L.playback.currentTrack) : null }),
          queue: () => L.playback.queue.map(toTrackInfo),
          play: () => { if (!L.playback.isPlaying) L.playback.togglePlay(); },
          pause: () => { if (L.playback.isPlaying) L.playback.togglePlay(); },
          toggle: () => L.playback.togglePlay(),
          next: () => L.playback.next(), previous: () => L.playback.previous(),
          seek: (s) => L.playback.seek(s), setVolume: (v) => L.playback.setVolume(v),
          playTrack: (id) => { const t = findTrack(id); if (!t) return false; L.playback.playTrack(t, L.playback.queue.length ? L.playback.queue : [t]); return true; },
        },
        library: {
          tracks: (q, limit = 100) => {
            const needle = (q ?? "").toLowerCase();
            return L.tracks.filter((t) => !needle || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(needle)).slice(0, limit).map(toTrackInfo);
          },
          playlists: () => L.playlists.map((p) => ({ id: p.id, name: p.name, trackIds: p.trackIds.slice(0, 500) })),
          trackPath: (id) => { const t = L.tracks.find((x) => x.id === id); return t && isLocalPath(t.path) ? t.path : null; },
        },
        metadata: {
          get: (id) => { const t = findTrack(id); return t ? { id: t.id, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, genre: t.genre, year: t.year, composer: t.composer } : null; },
          propose: async () => "unavailable", // replaced by the manager's onProposal hook below
        },
        filmstrip: { tracks: () => getFilmstripTracks().map(toTrackInfo) },
        stage: { state: () => ({ mode: L.ui.videoMode ? "video" : "audio", hasArtwork: Boolean(L.playback.currentTrack?.artworkUrl) }) },
        lyrics: {
          state: () => ({ available: Boolean(L.lyrics.document?.lines.length), lineCount: L.lyrics.document?.lines.length ?? 0 }),
          lines: () => ({ trackId: L.lyrics.document?.trackId ?? null, lines: (L.lyrics.document?.lines ?? []).map((x) => x.text) }),
        },
        ui: { notify: (name, title, body) => L.push(`${name}: ${title}`, body) },
        exec: async (program, args, opts) => {
          const r = await invoke<{ code: number | null; stdout: string; stderr: string; timed_out: boolean }>("ext_exec", { program, args, timeoutMs: opts.timeoutMs });
          return { code: r.code, stdout: r.stdout, stderr: r.stderr, timedOut: r.timed_out };
        },
        fetch: async (url, init) => {
          const allowed = [new URL(url).hostname.toLowerCase()];
          if (desktop) {
            const r = await invoke<{ status: number; ok: boolean; text: string }>("ext_fetch", { url, method: init.method, headers: Object.entries(init.headers ?? {}), body: init.body ?? null, allowedHosts: allowed, timeoutMs: 20_000 });
            return r;
          }
          const resp = await serviceFetch(url, { method: init.method, headers: init.headers, body: init.body, redirect: "manual" });
          return { status: resp.status, ok: resp.ok, text: await resp.text() };
        },
        storage: {
          get: (id, key) => { try { return localStorage.getItem(`blackmusic:ext:${id}:${key}`); } catch { return null; } },
          set: (id, key, v) => { try { localStorage.setItem(`blackmusic:ext:${id}:${key}`, v); } catch { /* quota */ } },
          remove: (id, key) => { try { localStorage.removeItem(`blackmusic:ext:${id}:${key}`); } catch { /* ignore */ } },
          bytesUsed: (id) => { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(`blackmusic:ext:${id}:`)) n += (localStorage.getItem(k) ?? "").length; } } catch { /* ignore */ } return n; },
        },
      };
    };
    managerRef.current = new ExtensionManager(bridge, {
      onProposal: async (id, patch, source) => {
        const track = live.current.tracks.find((t) => t.id === id);
        if (!track || !isLocalPath(track.path)) return "unavailable"; // only real library files can have their tags edited
        setProposal({ track, data: { fields: patch as MetadataFields as MetadataProposal["fields"], source } });
        return "opened";
      },
    });
  }
  const manager = managerRef.current;

  useEffect(() => { void manager.loadAll(); }, [manager]);

  // ---- app events → subscribed extensions ----
  useEffect(() => { manager.publish("playback:state", { isPlaying: playback.isPlaying }); }, [manager, playback.isPlaying]);
  useEffect(() => { manager.publish("playback:track", playback.currentTrack ? toTrackInfo(playback.currentTrack) : null); }, [manager, playback.currentTrack?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { manager.publish("library:changed", { count: tracks.length }); }, [manager, tracks.length]);
  // The app uses a hash router, so route changes are hash changes (no import of the router module — that would be a cycle through the pages).
  useEffect(() => {
    const on = () => manager.publish("navigation:route", { path: window.location.hash.replace(/^#/, "").split("?")[0] || "/" });
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [manager]);

  const value = useMemo(() => ({ manager }), [manager]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {proposal && <EditMetadataModal track={proposal.track} proposal={proposal.data} onClose={() => setProposal(null)} />}
    </Ctx.Provider>
  );
}

export function useExtensions() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useExtensions must be used within ExtensionsProvider");
  const snap = useSyncExternalStore(v.manager.subscribe, v.manager.getSnapshot);
  return { manager: v.manager, ...snap };
}
