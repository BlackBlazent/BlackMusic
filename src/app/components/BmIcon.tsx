import "./BmIcon.css";

/** Names of the original BlackMusic toolbar icons in public/assets/media/images/icons/general/playground/ (built by scripts/build-icons.mjs). */
export type BmIconName =
  | "cutter" | "lyrics-file" | "lyrics-style" | "normalizer" | "focus-zones" | "pitch" | "meet-room" | "equalizer"
  | "filters" | "visualizer" | "insights" | "radio" | "mood" | "deepsleep" | "auto-volume" | "close" | "play" | "locate" | "bolt" | "minimize" | "restore";

export const BM_ICON_BASE = "/assets/media/images/icons/general/playground";

/**
 * A functional control icon is an <img> of a designed .svg file — never a Unicode glyph or emoji (spec 5.4 / 19.5). Decorative to assistive
 * tech (the button carries the aria-label / tooltip). `src` also accepts a full URL so extensions (RavenSyntha) can supply validated icons.
 */
export function BmIcon({ name, src, size = 18 }: { name?: BmIconName; src?: string; size?: number }) {
  return <img className="bm-icon" src={src ?? `${BM_ICON_BASE}/${name}.svg`} width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
}
