import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";

export const FADE_DELAY_MS = 3000;

/**
 * 3.1.0 (Part VII §7.2/7.3) — shared "hide the navigation controls after 3 s of inactivity" behaviour for BOTH the desktop dock and the
 * mobile dock.
 *  - The controls never hide while the user is on them: pointer inside, a touch on them, or keyboard focus within all hold them visible,
 *    and the countdown restarts when that ends.
 *  - They are revealed again only by `reveal()` — wired to the edge hot-zones — or by moving focus into them (keyboard / screen reader).
 *  - `enabled = false` ⇒ always visible (the normal navigation behaviour is untouched).
 */
export function useInactivityFade(enabled: boolean, delay = FADE_DELAY_MS) {
  const [visible, setVisible] = useState(true);
  const timer = useRef<number | null>(null);
  const holding = useRef(false);

  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const arm = useCallback(() => {
    clear();
    if (!enabled || holding.current) return;
    timer.current = window.setTimeout(() => setVisible(false), delay);
  }, [enabled, delay]);

  const reveal = useCallback(() => {
    setVisible(true);
    arm();
  }, [arm]);

  useEffect(() => {
    if (!enabled) {
      clear();
      holding.current = false;
      setVisible(true);
      return;
    }
    setVisible(true);
    arm();
    return clear;
  }, [enabled, arm]);

  const hold = useCallback(() => {
    holding.current = true;
    clear();
    setVisible(true);
  }, []);
  const release = useCallback(() => {
    holding.current = false;
    arm();
  }, [arm]);

  const bind = {
    onPointerEnter: hold,
    onPointerDown: hold,
    onPointerLeave: (_e: PointerEvent) => release(),
    onPointerCancel: release,
    onPointerUp: (e: PointerEvent) => { if (e.pointerType !== "mouse") release(); }, // a finger lifting is "done"; a mouse stays until it leaves
    onFocusCapture: hold,
    onBlurCapture: (e: FocusEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) release(); },
  };

  return { visible: !enabled || visible, reveal, bind };
}
