import type { Track } from "@/lib/types";
import { entriesToTracks } from "./ytdlpEntries";
import { limitedYtdlp, ytdlpAccessEnabled } from "./ytdlpAccess";

/**
 * 3.1.0 — browsing a service WITHOUT its API key, through yt-dlp (desktop only, switched on in Settings → Service API keys).
 *
 * SoundCloud and YouTube have a native route (a search prefix yt-dlp understands; full audio from the service's own public pages). Every other
 * service falls into "public" mode (below): its catalog can't be listed without its own key/login, so the same search runs on a public source.
 * Nothing here signs in to, or gets around, any service — a key added later simply takes over (serviceRegistry checks the key first).
 */
const ROUTES: Record<string, { search: (n: number, q: string) => string; defaultQuery: string }> = {
  soundcloud: { search: (n, q) => `scsearch${n}:${q}`, defaultQuery: "new music" },
  youtube: { search: (n, q) => `ytsearch${n}:${q}`, defaultQuery: "official audio" },
};

export const hasKeylessRoute = (serviceId: string): boolean => serviceId in ROUTES;

/**
 * Services whose own catalog can't be listed without their key/login (Spotify, Apple Music, Amazon Music, Tidal, Pandora, …) are browsed
 * in "public" mode instead: the same search, run on a public source, with each result kept under that service's tab. Playing one is
 * reported as a match on a public source (see sourceResolution) — never as the service's own stream.
 */
const PUBLIC_MATCH = { search: (n: number, q: string) => `ytsearch${n}:${q}`, defaultQuery: "top hits" };

/** Tracks for `serviceId` via yt-dlp, or null when this service has no route / access is off (the caller then asks for the key as before). */
export async function browseViaYtdlp(serviceId: string, query?: string, limit = 30): Promise<Track[] | null> {
  if (!ytdlpAccessEnabled()) return null;
  const route = ROUTES[serviceId] ?? PUBLIC_MATCH;
  const { ytdlp } = await import("@/lib/tools/ytdlpRunner");
  const n = Math.min(Math.max(limit, 5), 40);
  const target = route.search(n, (query ?? "").trim() || route.defaultQuery);
  const out = await limitedYtdlp(() => ytdlp([target, "--flat-playlist", "-J", "--no-warnings", "--skip-download"]));
  return entriesToTracks(serviceId, JSON.parse(out), limit, serviceId in ROUTES ? (serviceId as "youtube" | "soundcloud") : "youtube");
}
