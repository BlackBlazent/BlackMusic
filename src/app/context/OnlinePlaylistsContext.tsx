import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Track } from "@/lib/types";
import { isTauri } from "@/lib/platform";
import { ytdlp } from "@/lib/tools/ytdlpRunner";
import {
  ONLINE_PLAYLISTS_KEY, newPlaylist, parseStored, playlistFromYtdlpJson, providerFromUrl, toPlaylistTrack, withTracks,
  type OnlinePlaylist, type OnlinePlaylistTrack,
} from "@/lib/online/onlinePlaylists";

interface CreateInit { name: string; description?: string; genre?: string; mood?: string; category?: string; provider?: string }

interface OnlinePlaylistsValue {
  playlists: OnlinePlaylist[];
  create: (init: CreateInit) => OnlinePlaylist;
  update: (id: string, patch: Partial<Pick<OnlinePlaylist, "name" | "description" | "genre" | "mood" | "category">>) => void;
  remove: (id: string) => void;
  addTracks: (id: string, tracks: Track[]) => number;
  removeTrack: (id: string, trackId: string) => void;
  /** Desktop only (needs the bundled yt-dlp). Throws a readable Error when the link is unsupported or the tool is unavailable. */
  importFromUrl: (url: string) => Promise<OnlinePlaylist>;
  canImportLinks: boolean;
}

const Ctx = createContext<OnlinePlaylistsValue | null>(null);

/**
 * 3.1.0 (Part XII) — owns Online playlists. Local storage ONLY (never Supabase), independent of Library playlists. Keeps a ref mirror so several
 * quick actions in one tick (e.g. create + add) never overwrite each other.
 */
export function OnlinePlaylistsProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<OnlinePlaylist[]>([]);
  const ref = useRef<OnlinePlaylist[]>([]);

  useEffect(() => {
    try {
      const loaded = parseStored(localStorage.getItem(ONLINE_PLAYLISTS_KEY));
      ref.current = loaded;
      setPlaylists(loaded);
    } catch {
      /* storage unavailable — start empty */
    }
  }, []);

  const commit = useCallback((next: OnlinePlaylist[]) => {
    ref.current = next;
    setPlaylists(next);
    try {
      localStorage.setItem(ONLINE_PLAYLISTS_KEY, JSON.stringify(next));
    } catch {
      /* quota / private mode: the in-memory copy keeps working for this session */
    }
  }, []);

  const create = useCallback((init: CreateInit) => {
    const p = newPlaylist(init);
    commit([p, ...ref.current]);
    return p;
  }, [commit]);

  const update: OnlinePlaylistsValue["update"] = useCallback((id, patch) => {
    commit(ref.current.map((p) => (p.id === id ? { ...p, ...patch, name: (patch.name ?? p.name).trim() || p.name, updatedAt: Date.now() } : p)));
  }, [commit]);

  const remove = useCallback((id: string) => commit(ref.current.filter((p) => p.id !== id)), [commit]);

  const addTracks = useCallback((id: string, tracks: Track[]) => {
    const target = ref.current.find((p) => p.id === id);
    if (!target) return 0;
    const { playlist, added } = withTracks(target, tracks.map((t) => toPlaylistTrack(t)));
    if (added > 0) commit(ref.current.map((p) => (p.id === id ? playlist : p)));
    return added;
  }, [commit]);

  const removeTrack = useCallback((id: string, trackId: string) => {
    commit(ref.current.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((t: OnlinePlaylistTrack) => t.id !== trackId), updatedAt: Date.now() } : p)));
  }, [commit]);

  const importFromUrl = useCallback(async (raw: string) => {
    const url = raw.trim();
    const provider = providerFromUrl(url);
    if (!provider) throw new Error("That link isn't from a service BlackMusic supports (YouTube, SoundCloud, Audius, Spotify, Deezer, Tidal).");
    if (!isTauri()) throw new Error("Importing a playlist link needs the desktop app.");
    if (provider === "spotify" || provider === "deezer" || provider === "tidal") {
      throw new Error(`${provider === "spotify" ? "Spotify" : provider === "deezer" ? "Deezer" : "Tidal"} playlists can't be read from a link without that service's API — connect it in Settings and add its tracks from the Online page instead.`);
    }
    const out = await ytdlp(["--flat-playlist", "-J", "--no-warnings", "--yes-playlist", url]);
    const { name, description, tracks } = playlistFromYtdlpJson(out, url, provider);
    if (tracks.length === 0) throw new Error("No playable entries were found at that link.");
    const p = newPlaylist({ name, description, importedUrl: url, provider });
    const { playlist } = withTracks(p, tracks);
    commit([playlist, ...ref.current]);
    return playlist;
  }, [commit]);

  const value = useMemo<OnlinePlaylistsValue>(
    () => ({ playlists, create, update, remove, addTracks, removeTrack, importFromUrl, canImportLinks: isTauri() }),
    [playlists, create, update, remove, addTracks, removeTrack, importFromUrl],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOnlinePlaylists(): OnlinePlaylistsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOnlinePlaylists must be used within an OnlinePlaylistsProvider");
  return v;
}
