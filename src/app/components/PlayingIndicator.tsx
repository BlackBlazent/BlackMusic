import { useActivePlayState } from "@/app/context/PlaybackContext";
import "./PlayingIndicator.css";

/**
 * 3.1.0 (Part XIII) — the one active-play indicator used by every track list. It reflects the REAL player state:
 *  - animated bars  = this track is the current one AND the engine is playing;
 *  - still bars     = it is the current track but playback is paused / stopped / failed;
 *  - nothing        = any other track.
 * Pass `trackId` for a row, or `ids` for a container (playlist, album, folder) that holds the current track.
 */
export function PlayingIndicator({ trackId, ids, size = 14, className }: { trackId?: string; ids?: readonly string[]; size?: number; className?: string }) {
  const { trackId: current, playing } = useActivePlayState();
  if (!current) return null;
  const isCurrent = trackId !== undefined ? current === trackId : ids ? ids.includes(current) : false;
  if (!isCurrent) return null;
  return (
    <span
      className={["playing-indicator", className].filter(Boolean).join(" ")}
      data-state={playing ? "playing" : "paused"}
      role="img"
      aria-label={playing ? "Playing" : "Paused"}
      style={{ width: size, height: size }}
    >
      <i /><i /><i /><i />
    </span>
  );
}

/** For logic (not rendering): is this track the one that is actively playing right now? */
export function useIsActivelyPlaying(trackId: string | undefined): boolean {
  const { trackId: current, playing } = useActivePlayState();
  return Boolean(trackId) && current === trackId && playing;
}
