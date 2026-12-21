import type { ReactNode } from "react";
import { fallbackArtSrc, useFallbackArtSettings } from "@/lib/fallbackArt";

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * What to render where a track has no artwork. With fallback art enabled (Settings) it is the neon portrait image (animated GIF only when
 * "Animate fallback artwork" is on and the OS isn't asking for reduced motion); otherwise `fallback` (the previous icon) is kept.
 */
export function FallbackArt({ fallback }: { fallback: ReactNode }) {
  const settings = useFallbackArtSettings();
  const src = fallbackArtSrc(settings, prefersReducedMotion());
  if (!src) return <>{fallback}</>;
  return <img src={src} alt="" loading="lazy" draggable={false} data-fallback-art="true" />;
}
