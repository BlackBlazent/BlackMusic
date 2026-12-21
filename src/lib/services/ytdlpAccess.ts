import { useSyncExternalStore } from "react";
import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";
import { createRateLimiter, type LimiterConfig } from "./rateLimiter";

/**
 * 3.1.0 — Settings → Service API keys → "Use yt-dlp when a service has no API key" (DESKTOP ONLY).
 *
 * When a service has no key (or the person can't pay for one), the desktop app may use yt-dlp instead — browsing/searching the sources
 * yt-dlp can list on its own and playing through yt-dlp's own extractors (or a labelled public-source match for services whose audio is
 * DRM-protected) — but only at a pace that doesn't get the person's IP blocked. Mobile never uses it (Google Play policy).
 */
export type YtdlpSpeed = "gentle" | "balanced" | "fast";
export interface YtdlpAccessSettings { enabled: boolean; speed: YtdlpSpeed }

export const YTDLP_ACCESS_KEY = "blackmusic:ytdlpAccess";
const DEFAULTS: YtdlpAccessSettings = { enabled: true, speed: "balanced" };

export const SPEEDS: Record<YtdlpSpeed, LimiterConfig & { label: string; hint: string }> = {
  gentle: { label: "Gentle", hint: "about 6 lookups a minute — safest", minIntervalMs: 4000, maxPerMinute: 6, cooldownMs: 180_000 },
  balanced: { label: "Balanced", hint: "about 12 a minute", minIntervalMs: 2500, maxPerMinute: 12, cooldownMs: 120_000 },
  fast: { label: "Fast", hint: "about 24 a minute — more likely to be slowed down", minIntervalMs: 1200, maxPerMinute: 24, cooldownMs: 120_000 },
};

/** The one place yt-dlp may ever be offered: the desktop app. */
export const ytdlpAccessSupported = (): boolean => isTauri() && !isMobileOs();

let cache: YtdlpAccessSettings | null = null;
const listeners = new Set<() => void>();

function read(): YtdlpAccessSettings {
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(YTDLP_ACCESS_KEY) ?? "null");
    cache = { enabled: raw?.enabled !== false, speed: raw?.speed in SPEEDS ? raw.speed : DEFAULTS.speed };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function setYtdlpAccess(patch: Partial<YtdlpAccessSettings>): void {
  cache = { ...read(), ...patch };
  try { localStorage.setItem(YTDLP_ACCESS_KEY, JSON.stringify(cache)); } catch { /* quota / private mode */ }
  for (const l of listeners) l();
}

function subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
export const useYtdlpAccess = (): YtdlpAccessSettings => useSyncExternalStore(subscribe, read, () => DEFAULTS);

/** True when yt-dlp may be used for third-party services right now (desktop AND switched on). */
export const ytdlpAccessEnabled = (): boolean => ytdlpAccessSupported() && read().enabled;

const limiter = createRateLimiter();
/** Runs a yt-dlp call for a third-party service at the person's chosen pace, with cool-down when the service pushes back. */
export const limitedYtdlp = <T,>(fn: () => Promise<T>): Promise<T> => limiter.run(fn, SPEEDS[read().speed]);
export const ytdlpPausedUntil = (): number => limiter.pausedUntil();
