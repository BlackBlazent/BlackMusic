import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { usePersistentState } from "@/lib/usePersistentState";
import { useIsMobile } from "@/lib/useIsMobile";
import { openWindowCount } from "@/lib/windowStack";
import { useWindowStacking } from "@/lib/useWindowStacking";
import { CloseIcon, ExpandIcon, MinimizeIcon } from "@/app/layout/icons";
import { Overlay } from "./Overlay";

const TOPBAR = 56;
const FOOTER = 36;

interface Props {
  /** Unique key — position / size / minimized state are remembered per window. */
  id: string;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number | string;
  /** Initial height (only used with `resizable`; otherwise the window sizes to its content). */
  height?: number;
  defaultPosition?: { x: number; y: number };
  minimizable?: boolean;
  /** Keep children mounted while minimized (e.g. a playing video). */
  keepMounted?: boolean;
  /** Resizable from the bottom-right corner; size is remembered per window id. */
  resizable?: boolean;
  minWidth?: number;
  minHeight?: number;
  /** Escape closes this window — only when it is the topmost one. */
  closeOnEscape?: boolean;
  /** Extra controls in the title bar, before minimize / close. */
  actions?: ReactNode;
  /** Change this number to bring the window to the front (and restore it if minimized) — e.g. when its launcher is clicked again. */
  focusToken?: number;
}

/**
 * The reusable global window (§8.13): rendered in the overlay layer, so no page can clip it; draggable by its title bar from just under the navbar
 * to just above the footer; minimizable; optionally resizable; stacked by last interaction through the central window stack — the window you
 * click comes to the front, the others stay open behind it with their state intact. New windows cascade so they never hide each other exactly.
 */
export function FloatingWindow({
  id, title, onClose, children, width = 520, height = 440, defaultPosition, minimizable = true, keepMounted = false,
  resizable = false, minWidth = 280, minHeight = 160, closeOnEscape = false, actions, focusToken,
}: Props) {
  const initialPos = useRef(defaultPosition ?? (() => { const n = openWindowCount() % 8; return { x: 140 + n * 28, y: 100 + n * 28 }; })()).current;
  const [pos, setPos] = usePersistentState<{ x: number; y: number }>(`window.${id}.pos`, initialPos);
  const [minimized, setMinimized] = usePersistentState<boolean>(`window.${id}.min`, false);
  const [size, setSize] = usePersistentState<{ w: number; h: number }>(`window.${id}.size`, { w: typeof width === "number" ? width : 520, h: height });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const grip = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const { z, raise, isTop } = useWindowStacking();
  const mobile = useIsMobile(); // phones: a bottom sheet above the navigation bar — no dragging or resizing, same stacking, minimize and close

  const clamp = useCallback((x: number, y: number) => {
    const w = ref.current?.offsetWidth ?? 300;
    return {
      x: Math.min(Math.max(0, window.innerWidth - 80), Math.max(80 - w, x)),
      y: Math.min(window.innerHeight - FOOTER - 36, Math.max(TOPBAR, y)),
    };
  }, []);

  // Re-clamp when the browser window resizes so a window can never be stranded off-screen.
  useEffect(() => {
    const onResize = () => setPos((p) => clamp(p.x, p.y));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clamp, setPos]);

  useEffect(() => {
    if (!closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop()) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeOnEscape, isTop, onClose]);

  // Launcher clicked again → bring to front and restore.
  const firstToken = useRef(focusToken);
  useEffect(() => {
    if (focusToken === firstToken.current) return;
    raise();
    setMinimized(false);
  }, [focusToken, raise, setMinimized]);

  const onDown = (e: PointerEvent) => {
    if (mobile) return;
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => { if (drag.current) setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy)); };
  const onUp = () => { drag.current = null; setDragging(false); };
  const stop = (e: PointerEvent) => e.stopPropagation();

  const onGripDown = (e: PointerEvent) => {
    e.stopPropagation();
    grip.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onGripMove = (e: PointerEvent) => {
    const g = grip.current;
    if (!g) return;
    const maxW = window.innerWidth - pos.x - 8, maxH = window.innerHeight - FOOTER - pos.y - 8;
    setSize({ w: Math.round(Math.min(maxW, Math.max(minWidth, g.w + e.clientX - g.x))), h: Math.round(Math.min(maxH, Math.max(minHeight, g.h + e.clientY - g.y))) });
  };
  const onGripUp = () => { grip.current = null; };

  const canResize = resizable && !minimized && !mobile;
  return (
    <Overlay layer="window">
      <div
        ref={ref}
        className="bm-window"
        data-dragging={dragging}
        data-minimized={minimized}
        data-resizable={canResize}
        data-mobile={mobile}
        style={mobile ? { zIndex: z } : { left: pos.x, top: Math.max(TOPBAR, pos.y), width: minimized ? 240 : resizable ? size.w : width, height: canResize ? size.h : undefined, zIndex: z }}
        onPointerDownCapture={raise}
        role="dialog"
        aria-label={typeof title === "string" ? title : undefined}
      >
        <div className="bm-window__header" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={() => minimizable && setMinimized((v) => !v)}>
          <span className="bm-window__title">{title}</span>
          {actions}
          {minimizable && (
            <button type="button" onPointerDown={stop} onClick={() => setMinimized((v) => !v)} aria-label={minimized ? "Restore" : "Minimize"} title={minimized ? "Restore" : "Minimize"}>
              {minimized ? <ExpandIcon /> : <MinimizeIcon />}
            </button>
          )}
          <button type="button" onPointerDown={stop} onClick={onClose} aria-label="Close" title="Close">
            <CloseIcon />
          </button>
        </div>
        {(!minimized || keepMounted) && (
          <div className="bm-window__body" hidden={minimized}>
            {children}
          </div>
        )}
        {canResize && <div className="bm-window__grip" onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={onGripUp} role="separator" aria-label="Resize window" />}
      </div>
    </Overlay>
  );
}