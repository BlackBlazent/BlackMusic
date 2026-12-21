import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { MAX_HEIGHT, MIN_HEIGHT, setTerminalUi, useTerminalUi } from "@/lib/terminal/terminalUi";
import { terminalSupported } from "@/lib/terminal/terminalApi";
import { TerminalPanel } from "./TerminalPanel";

/**
 * 3.1.0 (Part XIV §14.2) — the terminal's slot under the Up Next film strip. It is a separate, resizable row: opening it never replaces or
 * shrinks the strip permanently (closing it gives the space back), and the drag handle (or ↑/↓ on the focused handle) resizes it.
 * Desktop only — renders nothing on mobile or in a plain browser.
 */
export function TerminalDock() {
  const ui = useTerminalUi();
  const drag = useRef<{ y: number; h: number } | null>(null);
  if (!terminalSupported() || !ui.open) return null;

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, h: ui.height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setTerminalUi({ height: drag.current.h + (drag.current.y - e.clientY) });
  };
  const onUp = () => { drag.current = null; };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp") { e.preventDefault(); setTerminalUi({ height: ui.height + 24 }); }
    if (e.key === "ArrowDown") { e.preventDefault(); setTerminalUi({ height: ui.height - 24 }); }
  };

  return (
    <div className="tp-dock">
      <div
        className="tp-dock__handle" role="separator" aria-orientation="horizontal" aria-label="Resize terminal"
        aria-valuemin={MIN_HEIGHT} aria-valuemax={MAX_HEIGHT} aria-valuenow={ui.height} tabIndex={0}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
      />
      <TerminalPanel height={ui.height} onClose={() => setTerminalUi({ open: false })} onSessionsChange={(n) => setTerminalUi({ sessions: n })} />
    </div>
  );
}
