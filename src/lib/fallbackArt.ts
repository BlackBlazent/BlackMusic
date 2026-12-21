import { useSyncExternalStore } from "react";

/**
 * 3.1.0 (Part XI) — fallback album art for tracks with no cover, instead of the old TV/Playground icon.
 * Two settings (Settings → Appearance): "Use fallback artwork" (a still neon portrait) and "Animate fallback artwork" (the glow GIF).
 * A tiny external store so every list/player updates the moment the setting changes, without a provider.
 */
export interface FallbackArtSettings {
  enabled: boolean;
  animated: boolean;
}

const KEY = "blackmusic:fallbackArt:v1";
export const FALLBACK_STILL = "/assets/media/images/art/mystery-portrait.png";
export const FALLBACK_ANIMATED = "/assets/media/images/art/mystery-portrait-animated.gif";
const DEFAULTS: FallbackArtSettings = { enabled: true, animated: false };

let cache: FallbackArtSettings | null = null;
const listeners = new Set<() => void>();

function read(): FallbackArtSettings {
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    cache = { enabled: raw?.enabled !== false, animated: raw?.animated === true };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function setFallbackArt(patch: Partial<FallbackArtSettings>): void {
  cache = { ...read(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* quota / private mode */ }
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function useFallbackArtSettings(): FallbackArtSettings {
  return useSyncExternalStore(subscribe, read, () => DEFAULTS);
}

/** The image to show for a track with no artwork, or null when the user turned fallback art off (callers then keep their icon). */
export function fallbackArtSrc(s: FallbackArtSettings, reducedMotion: boolean): string | null {
  if (!s.enabled) return null;
  return s.animated && !reducedMotion ? FALLBACK_ANIMATED : FALLBACK_STILL;
}
