import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type TouchEvent as RTouchEvent } from "react";
import { Overlay } from "@/app/overlay/Overlay";
import type { TrackMenuItem } from "./TrackMenu";
import "./TrackMenu.css";

/**
 * 3.1.0 (Part X) — the individual audio context menu. Desktop: right-click. Mobile: long-press (≈500 ms, cancelled by movement or lift).
 * It reuses the existing "More (…)" look (track-menu__panel / __item) and layer, but is anchored to the pointer, and each page decides its own
 * entries (Local/Home vs Library vs Online — not one menu forced everywhere).
 *
 *   const ctx = useTrackContextMenu();
 *   <div {...ctx.bind(() => items)}>…</div>   {ctx.element}
 */
const PANEL_WIDTH = 200;
const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;

interface OpenState { x: number; y: number; items: TrackMenuItem[] }

export function useTrackContextMenu() {
  const [open, setOpen] = useState<OpenState | null>(null);
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swallowClick = useRef(false);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const show = useCallback((x: number, y: number, items: TrackMenuItem[]) => {
    if (items.length === 0) return;
    setOpen({ x, y, items });
  }, []);

  const bind = useCallback(
    (getItems: () => TrackMenuItem[]) => ({
      onContextMenu: (e: RMouseEvent) => {
        e.preventDefault(); // also swallows the Android/WebView long-press context event, which we already handle ourselves
        e.stopPropagation();
        clearTimer();
        show(e.clientX, e.clientY, getItems());
      },
      onTouchStart: (e: RTouchEvent) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        start.current = { x: t.clientX, y: t.clientY };
        clearTimer();
        timer.current = window.setTimeout(() => {
          timer.current = null;
          swallowClick.current = true; // the finger lifting after a long-press must not also "play" the row
          if (typeof navigator.vibrate === "function") navigator.vibrate(12);
          show(start.current!.x, start.current!.y, getItems());
        }, LONG_PRESS_MS);
      },
      onTouchMove: (e: RTouchEvent) => {
        const s = start.current;
        const t = e.touches[0];
        if (s && t && Math.hypot(t.clientX - s.x, t.clientY - s.y) > MOVE_TOLERANCE) clearTimer();
      },
      onTouchEnd: clearTimer,
      onTouchCancel: clearTimer,
      onClickCapture: (e: RMouseEvent) => {
        if (swallowClick.current) {
          swallowClick.current = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
    }),
    [show],
  );

  useEffect(() => clearTimer, []);

  const element = open ? <ContextMenuPanel state={open} onClose={() => setOpen(null)} /> : null;
  return { bind, element, close: () => setOpen(null) };
}

function ContextMenuPanel({ state, onClose }: { state: OpenState; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: state.x, top: state.y });

  // Keep the panel fully on screen: shift left / flip above the pointer when there isn't room.
  useLayoutEffect(() => {
    const h = panelRef.current?.offsetHeight ?? state.items.length * 36 + 8;
    const left = Math.min(Math.max(8, state.x), window.innerWidth - PANEL_WIDTH - 8);
    const top = state.y + h + 8 > window.innerHeight ? Math.max(8, state.y - h) : state.y;
    setPos({ left, top });
  }, [state]);

  useEffect(() => {
    const onDown = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // A short delay so the touch that opened the menu (still lifting) doesn't immediately close it.
    const arm = window.setTimeout(() => {
      document.addEventListener("mousedown", onDown);
      document.addEventListener("touchstart", onDown, { passive: true });
    }, 250);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.clearTimeout(arm);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return (
    <Overlay layer="popover">
      <div ref={panelRef} className="track-menu__panel" role="menu" style={{ left: pos.left, top: pos.top, width: PANEL_WIDTH, position: "fixed" }} onContextMenu={(e) => e.preventDefault()}>
        {state.items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className="track-menu__item"
            data-danger={item.danger}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>
    </Overlay>
  );
}
