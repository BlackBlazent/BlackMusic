import type { Track } from "@/lib/types";

/**
 * 3.1.0 (Part XII) — ONLINE playlists. Deliberately a different model from Library playlists (PlaylistsContext):
 *  - owned by the Online page, saved ONLY in local storage on this device (never Supabase);
 *  - they store track METADATA + the original provider/source ids/URLs/playback recipe, never audio files;
 *  - they stay visible whichever service is active, but a track only PLAYS through the service it came from (§12.3).
 */
export interface OnlinePlaylistTrack {
  /** Stable id — the original service id, e.g. "youtube:abc123", "deezer:42", "spotify:…". */
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artworkUrl?: string;
  /** Original source provider id ("youtube", "spotify", "deezer", "audius", …). */
  provider: string;
  /** The id as the provider knows it (id without the "provider:" prefix). */
  sourceId: string;
  /** Supported source URLs (page / stream) when the provider gave them. */
  sourceUrls: string[];
  /** Playback information needed to resolve a stream through the original source (see Track.resolve). */
  resolve?: Track["resolve"];
  /** Direct stream/preview URL when the provider hands one out (e.g. Deezer preview, Audius stream). */
  streamUrl?: string;
  addedAt: number;
}

export interface OnlinePlaylist {
  id: string;
  name: string;
  description: string;
  genre: string;
  mood: string;
  category: string;
  /** Link the playlist was imported from, if any. */
  importedUrl?: string;
  /** Provider the playlist came from (the provider of the first track / the import link). "mixed" when tracks span services. */
  provider: string;
  createdAt: number;
  updatedAt: number;
  tracks: OnlinePlaylistTrack[];
}

export const ONLINE_PLAYLISTS_KEY = "blackmusic:onlinePlaylists:v1";

/** Human label for a provider id; unknown ids are title-cased rather than guessed. */
export function providerLabel(provider: string): string {
  const known: Record<string, string> = {
    youtube: "YouTube", spotify: "Spotify", tidal: "Tidal", deezer: "Deezer", audius: "Audius", apple: "Apple Music",
    soundcloud: "SoundCloud", yandex: "Yandex Music", lastfm: "Last.fm", bmusic: "BlackMusic", blackmusic: "BlackMusic", mixed: "several services",
  };
  return known[provider] ?? (provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : "Unknown source");
}

/** "From Spotify" — explicit source label (§12.4). */
export const sourceLabel = (provider: string): string => `From ${providerLabel(provider)}`;

export function providerOf(track: Pick<Track, "id" | "provider">): string {
  if (track.provider) return track.provider;
  const prefix = track.id.split(":")[0];
  return prefix && prefix !== track.id ? prefix : "unknown";
}

/** Snapshot an online Track into the stored form (metadata + source information; no audio). */
export function toPlaylistTrack(track: Track, now = Date.now()): OnlinePlaylistTrack {
  const provider = providerOf(track);
  const sourceId = track.id.startsWith(`${provider}:`) ? track.id.slice(provider.length + 1) : track.id;
  const urls: string[] = [];
  if (track.resolve?.kind === "youtube") urls.push(`https://www.youtube.com/watch?v=${track.resolve.videoId}`);
  if (track.resolve?.kind === "url") urls.push(track.resolve.url);
  if (/^https?:\/\//.test(track.path)) urls.push(track.path);
  if (/^https?:\/\//.test(track.sourceUrl)) urls.push(track.sourceUrl);
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    artworkUrl: track.artworkUrl && !track.artworkUrl.startsWith("data:") ? track.artworkUrl : undefined, // no embedded blobs in local storage
    provider,
    sourceId,
    sourceUrls: [...new Set(urls)],
    resolve: track.resolve,
    streamUrl: /^https?:\/\//.test(track.sourceUrl) ? track.sourceUrl : undefined,
    addedAt: now,
  };
}

/** Back to a playable Track for the player. */
export function fromPlaylistTrack(t: OnlinePlaylistTrack): Track {
  return {
    id: t.id,
    path: t.sourceUrls[0] ?? "",
    title: t.title,
    artist: t.artist,
    album: t.album,
    duration: t.duration,
    sourceUrl: t.streamUrl ?? "",
    artworkUrl: t.artworkUrl,
    addedAt: t.addedAt,
    resolve: t.resolve,
    provider: t.provider,
  };
}

/**
 * §12.3 source-awareness. A stored track plays only through the service it came from, and only while that service is the active one.
 * (Custom/"mixed" playlists are judged per track.) Returns why it can't play so the UI can say so instead of silently failing.
 */
export function playability(track: OnlinePlaylistTrack, activeServiceId: string): { playable: boolean; reason?: string } {
  if (track.provider === activeServiceId) return { playable: true };
  return { playable: false, reason: `Plays through ${providerLabel(track.provider)} — switch to ${providerLabel(track.provider)} to play it.` };
}

export function newPlaylist(init: { name: string; description?: string; genre?: string; mood?: string; category?: string; importedUrl?: string; provider?: string }, now = Date.now()): OnlinePlaylist {
  return {
    id: `op_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: init.name.trim() || "Untitled playlist",
    description: init.description?.trim() ?? "",
    genre: init.genre?.trim() ?? "",
    mood: init.mood?.trim() ?? "",
    category: init.category?.trim() ?? "",
    importedUrl: init.importedUrl,
    provider: init.provider ?? "unknown",
    createdAt: now,
    updatedAt: now,
    tracks: [],
  };
}

/** Add tracks without duplicates; the playlist's provider becomes "mixed" if tracks from different services are combined. */
export function withTracks(p: OnlinePlaylist, tracks: OnlinePlaylistTrack[], now = Date.now()): { playlist: OnlinePlaylist; added: number } {
  const have = new Set(p.tracks.map((t) => t.id));
  const fresh = tracks.filter((t, i) => !have.has(t.id) && tracks.findIndex((x) => x.id === t.id) === i);
  if (fresh.length === 0) return { playlist: p, added: 0 };
  const all = [...p.tracks, ...fresh];
  const providers = new Set(all.map((t) => t.provider));
  const provider = providers.size > 1 ? "mixed" : [...providers][0] ?? p.provider;
  return { playlist: { ...p, tracks: all, provider, updatedAt: now }, added: fresh.length };
}

/** Defensive load: storage can hold anything (older build, hand-edited, corrupt). Bad entries are dropped, never thrown on. */
export function parseStored(raw: string | null): OnlinePlaylist[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.tracks))
      .map((p) => ({
        id: p.id, name: p.name, description: String(p.description ?? ""), genre: String(p.genre ?? ""), mood: String(p.mood ?? ""),
        category: String(p.category ?? ""), importedUrl: typeof p.importedUrl === "string" ? p.importedUrl : undefined,
        provider: String(p.provider ?? "unknown"), createdAt: Number(p.createdAt) || 0, updatedAt: Number(p.updatedAt) || 0,
        tracks: (p.tracks as OnlinePlaylistTrack[]).filter((t) => t && typeof t.id === "string" && typeof t.title === "string"),
      }));
  } catch {
    return [];
  }
}

/* ---------- Link import (desktop, yt-dlp) ---------- */

/** Which provider a pasted link belongs to — only providers BlackMusic really supports. */
export function providerFromUrl(url: string): string | null {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com" || host === "youtu.be") return "youtube";
  if (host === "soundcloud.com" || host.endsWith(".soundcloud.com")) return "soundcloud";
  if (host === "audius.co") return "audius";
  if (host === "open.spotify.com") return "spotify";
  if (host === "deezer.com" || host.endsWith(".deezer.com")) return "deezer";
  if (host === "tidal.com" || host === "listen.tidal.com") return "tidal";
  return null;
}

interface YtdlpEntry { id?: string; title?: string; uploader?: string; channel?: string; artist?: string; album?: string; duration?: number; thumbnail?: string; url?: string; webpage_url?: string; thumbnails?: { url: string }[] }

/** Map `yt-dlp --flat-playlist -J <url>` output to a playlist + tracks. Pure, so it can be tested without yt-dlp. */
export function playlistFromYtdlpJson(json: string, url: string, provider: string): { name: string; description: string; tracks: OnlinePlaylistTrack[] } {
  const data = JSON.parse(json) as { title?: string; description?: string; entries?: YtdlpEntry[] } & YtdlpEntry;
  const entries = Array.isArray(data.entries) ? data.entries : [data];
  const tracks: OnlinePlaylistTrack[] = [];
  for (const e of entries) {
    if (!e?.id || !e.title) continue; // private/deleted entries come back without a title
    const pageUrl = e.webpage_url ?? (e.url?.startsWith("http") ? e.url : undefined) ?? (provider === "youtube" ? `https://www.youtube.com/watch?v=${e.id}` : undefined);
    tracks.push({
      id: `${provider}:${e.id}`,
      title: e.title,
      artist: (e.artist ?? e.uploader ?? e.channel ?? "").replace(/ - Topic$/, ""),
      album: e.album ?? "",
      duration: Math.round(e.duration ?? 0),
      artworkUrl: e.thumbnail ?? e.thumbnails?.[e.thumbnails.length - 1]?.url,
      provider,
      sourceId: e.id,
      sourceUrls: pageUrl ? [pageUrl] : [],
      resolve: provider === "youtube" ? { kind: "youtube", videoId: e.id } : undefined,
      addedAt: Date.now(),
    });
  }
  return { name: data.title ?? "Imported playlist", description: data.description?.slice(0, 280) ?? `Imported from ${url}`, tracks };
}
