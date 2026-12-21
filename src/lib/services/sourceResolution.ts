/**
 * 3.1.0 (Part VI) — intelligent source resolution.
 *
 *   User Request → Service Adapter → Capability Detection → Source Resolution → Playback Engine
 *
 * Every service declares what it can really do (capabilities, auth, search/metadata/playback/playlists, fallback eligibility, known
 * restrictions) in ONE table, and a pure planner turns "play this track on this service, on this platform" into an ordered list of
 * allowed methods — or a clear, honest reason there isn't one. Nothing here bypasses DRM, subscriptions, authentication, private content
 * or a service's terms: a "listed" service is not automatically an extractable one.
 *
 * Priority (§6.1):  1. official integration  →  2. authorized alternative  →  3. yt-dlp (DESKTOP ONLY, public sources)  →  4. clear response.
 * Mobile (§6.4) shares this table and planner but is never offered the yt-dlp step: `desktopExtraction` is false there by construction.
 */

export type Auth = "none" | "api-key" | "oauth" | "subscription" | "custom-endpoint";
export type Availability = "yes" | "limited" | "no";

export interface ServiceAdapterInfo {
  id: string;
  name: string;
  /** What the app genuinely ships for this service today. */
  integration: "integrated" | "declared-only" | "custom-endpoint";
  auth: Auth;
  search: Availability;
  metadata: Availability;
  /** How full-length playback is achieved through the OFFICIAL integration, if at all. */
  playback: "direct-stream" | "preview-only" | "official-player" | "none";
  playlists: Availability;
  /**
   * yt-dlp use for THIS service (desktop only):
   *  - "native": public pages of the service itself may be handed to yt-dlp (public content, no login, no DRM);
   *  - "match":  the service's own audio is DRM/paid and is never extracted — yt-dlp may only search a PUBLIC upload of the same
   *              recording elsewhere, and the result is labelled as a match, never presented as the service's own stream;
   *  - "never":  not used.
   */
  ytdlp: "native" | "match" | "never";
  /** Can a title/artist match on another public source be offered when the service itself can't play it? */
  fallbackEligible: boolean;
  restrictions: string[];
}

export const ADAPTERS: Record<string, ServiceAdapterInfo> = {
  bmusic: { id: "bmusic", name: "BlackMusic", integration: "integrated", auth: "none", search: "yes", metadata: "yes", playback: "direct-stream", playlists: "yes", ytdlp: "never", fallbackEligible: false, restrictions: ["Your own local/offline files."] },
  audius: { id: "audius", name: "Audius", integration: "integrated", auth: "none", search: "yes", metadata: "yes", playback: "direct-stream", playlists: "yes", ytdlp: "native", fallbackEligible: true, restrictions: ["Artists can restrict individual tracks."] },
  youtube: { id: "youtube", name: "YouTube", integration: "integrated", auth: "api-key", search: "yes", metadata: "yes", playback: "none", playlists: "yes", ytdlp: "native", fallbackEligible: true, restrictions: ["No official audio-only playback API.", "Age-restricted, private and region-locked videos can't be played.", "Desktop only: stream extraction isn't used on mobile."] },
  soundcloud: { id: "soundcloud", name: "SoundCloud", integration: "integrated", auth: "api-key", search: "yes", metadata: "yes", playback: "preview-only", playlists: "yes", ytdlp: "native", fallbackEligible: true, restrictions: ["Private and subscription-only tracks aren't available."] },
  deezer: { id: "deezer", name: "Deezer", integration: "integrated", auth: "none", search: "yes", metadata: "yes", playback: "preview-only", playlists: "limited", ytdlp: "match", fallbackEligible: true, restrictions: ["Public API gives 30-second previews only; full tracks are subscription/DRM."] },
  spotify: { id: "spotify", name: "Spotify", integration: "integrated", auth: "oauth", search: "yes", metadata: "yes", playback: "official-player", playlists: "yes", ytdlp: "match", fallbackEligible: true, restrictions: ["Full playback needs Spotify Premium and Spotify's own player.", "DRM-protected: audio is never extracted."] },
  tidal: { id: "tidal", name: "Tidal", integration: "integrated", auth: "subscription", search: "yes", metadata: "yes", playback: "none", playlists: "limited", ytdlp: "match", fallbackEligible: true, restrictions: ["Developer API is invite-only.", "Streams are DRM-protected: audio is never extracted."] },
  apple: { id: "apple", name: "Apple Music", integration: "integrated", auth: "subscription", search: "yes", metadata: "yes", playback: "none", playlists: "limited", ytdlp: "match", fallbackEligible: true, restrictions: ["Needs a developer token and an Apple Music subscription.", "DRM-protected: audio is never extracted."] },
  amazon: { id: "amazon", name: "Amazon Music", integration: "integrated", auth: "subscription", search: "limited", metadata: "limited", playback: "none", playlists: "no", ytdlp: "match", fallbackEligible: true, restrictions: ["Web API is alpha / invite-only.", "DRM-protected: audio is never extracted."] },
  yandex: { id: "yandex", name: "Yandex Music", integration: "integrated", auth: "oauth", search: "yes", metadata: "yes", playback: "none", playlists: "limited", ytdlp: "match", fallbackEligible: true, restrictions: ["Needs an account token; availability is region-restricted.", "Audio is never extracted."] },
  lastfm: { id: "lastfm", name: "Last.fm", integration: "integrated", auth: "api-key", search: "yes", metadata: "yes", playback: "none", playlists: "no", ytdlp: "match", fallbackEligible: true, restrictions: ["Last.fm is a catalogue / scrobble service — it has no audio. Tracks are matched to a public source to play."] },
  pandora: { id: "pandora", name: "Pandora", integration: "custom-endpoint", auth: "custom-endpoint", search: "limited", metadata: "limited", playback: "none", playlists: "no", ytdlp: "match", fallbackEligible: true, restrictions: ["Pandora has no public API — works only against an endpoint you provide.", "Audio is never extracted."] },
};

export const adapterFor = (id: string): ServiceAdapterInfo =>
  ADAPTERS[id] ?? { id, name: id, integration: "declared-only", auth: "custom-endpoint", search: "limited", metadata: "limited", playback: "none", playlists: "no", ytdlp: "match", fallbackEligible: true, restrictions: ["Custom / unknown service — plays only what its own endpoint provides; otherwise matched to a public source (desktop)."] };

const AUTH_TEXT: Record<Auth, string> = { none: "no sign-in", "api-key": "works with an API key (Settings)", oauth: "sign in required", subscription: "subscription required", "custom-endpoint": "needs an address you provide (Settings)" };
const PLAY_TEXT: Record<ServiceAdapterInfo["playback"], string> = { "direct-stream": "plays in BlackMusic", "preview-only": "previews", "official-player": "plays through the service's own player", none: "finds music to play elsewhere in BlackMusic" };

/** A person-readable summary of a service — what it can do, never how BlackMusic does it. Used by the terminal's `integrations`. */
export function describeAdapter(a: ServiceAdapterInfo): string {
  return `${a.name} — ${AUTH_TEXT[a.auth]}; ${PLAY_TEXT[a.playback]}${a.playlists === "yes" ? "; playlists" : ""}`;
}

export type ResolutionMethod = "official" | "alternative" | "ytdlp";

export interface ResolutionEnv {
  /** Desktop app (Tauri, not Android/iOS) with a usable yt-dlp. The ONLY place extraction is ever allowed (§6.4). */
  desktopExtraction: boolean;
  /** The user is connected / authorised for this service. */
  authenticated: boolean;
  /** The track already carries a stream/preview URL from the service's own API. */
  hasDirectUrl: boolean;
  /** How the track is addressed: a YouTube video / public page, or just artist+title to be matched. */
  recipe: "youtube" | "search" | "none";
  /** Desktop, but the person switched yt-dlp off in Settings → Service API keys (3.1.0). */
  extractionOffByUser?: boolean;
}

export interface ResolutionStep {
  method: ResolutionMethod;
  /** Human-readable, honest description (shown in diagnostics; never calls a match "official"). */
  label: string;
}

export interface ResolutionPlan {
  steps: ResolutionStep[];
  /** True when the audio will come from a different public source than the track's own service (a match, not the service's stream). */
  isMatch: boolean;
  /** When no step is available: why, in words a person can act on. */
  blocked?: { code: "needs-auth" | "drm" | "unsupported" | "mobile" | "ytdlp-off"; message: string };
}

export function planResolution(adapterId: string, env: ResolutionEnv): ResolutionPlan {
  const a = adapterFor(adapterId);
  const steps: ResolutionStep[] = [];

  // 1. Official integration.
  if (env.hasDirectUrl) steps.push({ method: "official", label: `${a.name} stream` });

  // 2. Authorized alternative: public, keyless, officially offered endpoints (Audius streams, Deezer 30 s previews).
  if (a.fallbackEligible && env.recipe !== "none") steps.push({ method: "alternative", label: "Public preview / open-catalog match (Deezer preview, Audius)" });

  // 3. yt-dlp — desktop only, and only in the way the adapter allows.
  if (env.desktopExtraction && env.recipe !== "none" && a.ytdlp !== "never") {
    steps.splice(env.hasDirectUrl ? 1 : 0, 0, {
      method: "ytdlp",
      label: a.ytdlp === "native" ? `${a.name} public page` : `Public upload matched by title/artist (not ${a.name}'s own stream)`,
    });
  }

  const isMatch = !env.hasDirectUrl || steps[0]?.method === "alternative" || (steps[0]?.method === "ytdlp" && a.ytdlp === "match");
  if (steps.length > 0) return { steps, isMatch };

  // 4. A clear response instead of a broken playback state.
  if (env.extractionOffByUser && a.ytdlp !== "never" && env.recipe !== "none") {
    return { steps, isMatch: false, blocked: { code: "ytdlp-off", message: `Turn on online access without keys in Settings → Service API keys to play this ${a.name} track, or add a key for ${a.name}.` } };
  }
  if (!env.desktopExtraction && a.ytdlp !== "never" && env.recipe !== "none") {
    return { steps, isMatch: false, blocked: { code: "mobile", message: `This ${a.name} track can't be played on this device. Open it in ${a.name}, or choose another source.` } };
  }
  if (a.auth !== "none" && !env.authenticated) {
    return { steps, isMatch: false, blocked: { code: "needs-auth", message: `Connect ${a.name} in Settings to play this track.` } };
  }
  if (a.restrictions.some((r) => /DRM/i.test(r))) {
    return { steps, isMatch: false, blocked: { code: "drm", message: `${a.name} doesn't allow this track to be played here. Open it in ${a.name}, or add the same song from another service.` } };
  }
  return { steps, isMatch: false, blocked: { code: "unsupported", message: `${a.name} doesn't offer a way to play this track here.` } };
}

/** Turns the last technical error into the message the person sees, keeping the useful part and adding what to do. */
export function failureMessage(adapterId: string, env: ResolutionEnv, lastError?: string): string {
  const plan = planResolution(adapterId, env);
  if (plan.blocked) return plan.blocked.message;
  const a = adapterFor(adapterId);
  return `No playable source was found for this ${a.name} track${lastError ? ` (${lastError})` : ""}. Try again later, or play it from another service.`;
}
