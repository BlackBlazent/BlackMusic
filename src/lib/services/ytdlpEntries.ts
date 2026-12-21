import type { Track } from "@/lib/types";

/** One row of `yt-dlp --flat-playlist -J` output (only the fields BlackMusic reads). */
export interface YtdlpEntry {
  id?: string; title?: string; url?: string; webpage_url?: string; duration?: number | null;
  uploader?: string | null; channel?: string | null; artist?: string | null; creator?: string | null;
  thumbnails?: { url?: string; width?: number }[] | null; thumbnail?: string | null; ie_key?: string | null;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * Maps a yt-dlp search row to a Track for `serviceId` (youtube | soundcloud). YouTube rows play through their video id; SoundCloud rows
 * through their own public page URL. Returns null for rows that can't be played (no id / URL, or a non-track row such as a channel).
 */
export function entryToTrack(serviceId: "youtube" | "soundcloud" | string, e: YtdlpEntry, now = Date.now(), source: "youtube" | "soundcloud" = serviceId === "soundcloud" ? "soundcloud" : "youtube"): Track | null {
  const title = clean(e.title);
  if (!title) return null;
  const pageUrl = e.webpage_url || (e.url && /^https?:/i.test(e.url) ? e.url : "");
  let resolve: Track["resolve"];
  if (source === "youtube") {
    const id = e.id || /[?&]v=([\w-]{6,})/.exec(pageUrl)?.[1];
    if (!id || /^UC[\w-]{20,}$/.test(id)) return null; // channel / playlist rows aren't tracks
    resolve = { kind: "youtube", videoId: id };
  } else {
    if (!pageUrl) return null;
    resolve = { kind: "url", url: pageUrl };
  }
  const thumbs = (e.thumbnails ?? []).filter((t) => t?.url).sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  const art = thumbs[0]?.url ?? e.thumbnail ?? undefined;
  const key = resolve.kind === "youtube" ? resolve.videoId : e.id || pageUrl;
  return {
    id: `${serviceId}:${key}`, path: "", title,
    artist: clean(e.artist) || clean(e.creator) || clean(e.uploader) || clean(e.channel) || "Unknown artist",
    album: "", duration: Math.max(0, Math.round(e.duration ?? 0)), sourceUrl: "", artworkUrl: art, addedAt: now, provider: serviceId, resolve,
  };
}

export function entriesToTracks(serviceId: string, json: unknown, limit = 30, source?: "youtube" | "soundcloud"): Track[] {
  const entries = (json as { entries?: YtdlpEntry[] } | null)?.entries ?? [];
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const e of entries) {
    const t = e ? entryToTrack(serviceId, e, Date.now(), source) : null;
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id); out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
