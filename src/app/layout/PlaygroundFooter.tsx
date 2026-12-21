import { useEffect, useRef, useState, type PointerEvent } from "react";
import { usePersistentState } from "@/lib/usePersistentState";
import { usePlayback } from "@/app/context/PlaybackContext";
import { formatDuration } from "@/lib/formatDuration";
import { FallbackArt } from "@/app/components/FallbackArt";
import { setTerminalUi, useTerminalUi } from "@/lib/terminal/terminalUi";
import { terminalSupported } from "@/lib/terminal/terminalApi";
import { TerminalPanel } from "@/pages/playground/TerminalPanel";
import { ChevronsLeftIcon, PlaygroundIcon } from "./icons";
import "./PlaygroundFooter.css";

const QUEUE_H = 118;      // the horizontal Up Next row
const HANDLE_H = 10;
const MIN_TERMINAL = 160;
const MAX = 720;

/**
 * 3.1.0 (Part XIV §14.2) — the footer on the Playground. Global Playback is hidden there, so the footer is what is left of it:
 *
 *   resize bar            (drag up to expand the footer, double-click to collapse it)
 *   Up Next               (horizontal, scrolls left/right — the Playground's counterpart of the vertical queue used elsewhere)
 *   terminal              (desktop only; opened/closed from the footer's "Terminal" button)
 *
 * Outside the Playground the order is: resize bar → playback controls → vertical Up Next (see GlobalPlaybackBar).
 */
export function PlaygroundFooter() {
  const { queue, currentIndex, playTrack } = usePlayback();
  const ui = useTerminalUi();
  const termOn = terminalSupported() && ui.open;
  const [height, setHeight] = usePersistentState<number>("playgroundFooter.height", 0); // content height; 0 = only the resize bar shows
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ y: number; h: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  // Opening the terminal must make it visible: grow the footer to fit the queue row plus a usable terminal.
  useEffect(() => {
    if (termOn) setHeight((h) => Math.max(h, QUEUE_H + MIN_TERMINAL + HANDLE_H));
  }, [termOn, setHeight]);

  const clamp = (h: number) => Math.round(Math.min(MAX, Math.max(0, h)));
  const onDown = (e: PointerEvent<HTMLDivElement>) => { drag.current = { y: e.clientY, h: height }; setResizing(true); e.currentTarget.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent<HTMLDivElement>) => { if (drag.current) setHeight(clamp(drag.current.h + (drag.current.y - e.clientY))); };
  const onUp = () => { drag.current = null; setResizing(false); };

  const upNext = queue.slice(currentIndex + 1, currentIndex + 40);
  const expanded = height > 24;
  const showTerminal = termOn && height >= QUEUE_H + MIN_TERMINAL;
  const terminalHeight = Math.max(MIN_TERMINAL, height - QUEUE_H - HANDLE_H);
  const scrollBy = (dir: -1 | 1) => strip.current?.scrollBy({ left: dir * Math.max(240, strip.current.clientWidth * 0.8), behavior: "smooth" });

  return (
    <div className="pgf" data-expanded={expanded} data-resizing={resizing}>
      <div
        className="pgf__resize" role="separator" aria-orientation="horizontal" aria-label="Resize footer" tabIndex={0}
        aria-valuemin={0} aria-valuemax={MAX} aria-valuenow={height}
        title="Drag up to show Up Next and the terminal — double-click to collapse"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={() => setHeight(0)}
        onKeyDown={(e) => { if (e.key === "ArrowUp") { e.preventDefault(); setHeight(clamp(height + 24)); } if (e.key === "ArrowDown") { e.preventDefault(); setHeight(clamp(height - 24)); } }}
      />
      {expanded && (
        <div className="pgf__body" style={{ height }}>
          <section className="pgf__queue" aria-label="Up next" style={{ height: QUEUE_H }}>
            <header>
              <h3>Up next</h3>
              <span className="pgf__queue-nav">
                <button type="button" aria-label="Scroll Up Next left" onClick={() => scrollBy(-1)}><ChevronsLeftIcon /></button>
                <button type="button" aria-label="Scroll Up Next right" onClick={() => scrollBy(1)}><ChevronsLeftIcon style={{ transform: "scaleX(-1)" }} /></button>
              </span>
            </header>
            {upNext.length === 0 ? (
              <p className="pgf__empty">Nothing queued after this track.</p>
            ) : (
              <div className="pgf__strip" ref={strip}>
                {upNext.map((track, i) => (
                  <button key={`${track.id}-${i}`} type="button" className="pgf__item" onClick={() => playTrack(track, queue)} title={`${track.title} — ${track.artist}`}>
                    <span className="pgf__art">{track.artworkUrl ? <img src={track.artworkUrl} alt="" loading="lazy" /> : <FallbackArt fallback={<PlaygroundIcon />} />}</span>
                    <span className="pgf__meta"><strong>{track.title}</strong><small>{track.artist}</small><small>{formatDuration(track.duration)}</small></span>
                  </button>
                ))}
              </div>
            )}
          </section>
          {showTerminal && (
            <div className="pgf__terminal">
              <TerminalPanel height={terminalHeight} onClose={() => setTerminalUi({ open: false })} onSessionsChange={(n) => setTerminalUi({ sessions: n })} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
