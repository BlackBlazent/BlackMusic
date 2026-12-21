import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { usePlayback } from "@/app/context/PlaybackContext";
import { useSeekAnimation } from "@/lib/seekAnimation";
import { formatDuration } from "@/lib/formatDuration";
import "./SeekAnimations.css";

/**
 * 3.1.0 (spec 5.3 / 19.4) — THE timeline. The animation lives on this <input type="range"> itself (its own track pseudo-element),
 * not on a decorative layer above it, so the animated part is exactly the part that seeks, drags and takes keyboard input.
 *
 *  - The visible fill follows the real position; while playing it is interpolated per animation frame (smooth, no 4 Hz stepping)
 *    and re-synced to the media clock on every update, so it can never drift from actual playback.
 *  - Dragging / keyboard seeking show the pointer's value immediately and are never fought by the interpolation.
 *  - Paused or stopped: the motion stops (data-playing="false"). Buffering: the fill pulses instead of animating forward.
 *  - prefers-reduced-motion and the "Classic" style render a still bar.
 */
export function TimelineSlider({
  position,
  duration,
  disabled,
  onSeek,
  className,
  label = "Seek",
}: {
  position: number;
  duration: number;
  disabled?: boolean;
  onSeek: (seconds: number) => void;
  className?: string;
  label?: string;
}) {
  const { isPlaying, playbackRate, audioElement } = usePlayback();
  const [anim] = useSeekAnimation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [buffering, setBuffering] = useState(false);
  const [valueText, setValueText] = useState("");

  // Latest values for the animation loop without re-subscribing it every render.
  const base = useRef({ pos: position, at: performance.now() });
  const dragging = useRef(false);
  const live = useRef({ duration, playing: isPlaying, rate: playbackRate });
  live.current = { duration, playing: isPlaying, rate: playbackRate };

  const paint = (seconds: number) => {
    const el = inputRef.current;
    if (!el) return;
    const d = live.current.duration;
    const ratio = d > 0 ? Math.min(1, Math.max(0, seconds / d)) : 0;
    el.style.setProperty("--seek-ratio", String(ratio));
    if (Number(el.value) !== seconds) el.value = String(seconds);
  };

  // A new position from the media clock (or a new track/duration) re-bases the interpolation.
  useEffect(() => {
    base.current = { pos: position, at: performance.now() };
    if (!dragging.current) paint(Math.min(position, duration || 0));
    setValueText(`${formatDuration(position)} of ${formatDuration(duration)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position, duration]);

  // Smooth movement between media-clock updates — only while actually playing.
  useEffect(() => {
    if (!isPlaying || !(duration > 0)) return;
    let raf = 0;
    const tick = (now: number) => {
      if (!dragging.current) {
        const elapsed = Math.min(1.2, (now - base.current.at) / 1000); // never run ahead of the clock by more than ~1 s
        paint(Math.min(live.current.duration, base.current.pos + elapsed * live.current.rate));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, duration]);

  // Buffering state from the shared media element.
  useEffect(() => {
    const a = audioElement;
    if (!a) return;
    const on = () => setBuffering(true);
    const off = () => setBuffering(false);
    a.addEventListener("waiting", on);
    for (const e of ["playing", "canplay", "seeked", "pause", "emptied"]) a.addEventListener(e, off);
    return () => {
      a.removeEventListener("waiting", on);
      for (const e of ["playing", "canplay", "seeked", "pause", "emptied"]) a.removeEventListener(e, off);
    };
  }, [audioElement]);

  const seekTo = (seconds: number) => {
    base.current = { pos: seconds, at: performance.now() };
    paint(seconds);
    onSeek(seconds);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Browsers already move a range by one step; give long tracks useful keyboard jumps.
    if (disabled || !(duration > 0)) return;
    const big = e.shiftKey ? 30 : 5;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      seekTo(Math.min(duration, Math.max(0, Number(inputRef.current?.value ?? position) + dir * big)));
    }
  };

  return (
    <input
      ref={inputRef}
      type="range"
      className={["timeline-slider", className].filter(Boolean).join(" ")}
      min={0}
      max={duration || 0}
      step={0.1}
      defaultValue={Math.min(position, duration || 0)}
      disabled={disabled || !(duration > 0)}
      aria-label={label}
      aria-valuetext={valueText}
      data-anim={anim}
      data-playing={isPlaying && !buffering}
      data-buffering={buffering && isPlaying}
      onPointerDown={() => { dragging.current = true; }}
      onPointerUp={() => { dragging.current = false; base.current = { pos: Number(inputRef.current?.value ?? 0), at: performance.now() }; }}
      onPointerCancel={() => { dragging.current = false; }}
      onBlur={() => { dragging.current = false; }}
      onInput={(e) => seekTo(Number((e.target as HTMLInputElement).value))}
      onKeyDown={onKeyDown}
    />
  );
}
