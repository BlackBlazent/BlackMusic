import { useCallback, useEffect, useRef, useState } from "react";
import { isTopWindow, raiseWindow, registerWindow, unregisterWindow } from "./windowStack";

/**
 * 3.1.0 (§8.13) — the ONE way a floating window takes part in the popup hierarchy: it registers on mount, gets the next stacking index,
 * is raised whenever it is interacted with (`raise`), and can ask whether it is the topmost (`isTop`, e.g. so Escape closes only the front window).
 * Stacking indices come from the central window stack (lib/windowStack.ts) — no component picks its own z-index.
 */
export function useWindowStacking() {
  const win = useRef<{ id: number; z: number }>({ id: -1, z: 10 });
  const [z, setZ] = useState(10);
  useEffect(() => {
    const w = registerWindow(); // re-registers after a StrictMode remount too
    win.current = w;
    setZ(w.z);
    return () => unregisterWindow(w.id);
  }, []);
  const raise = useCallback(() => setZ(raiseWindow(win.current.id)), []);
  const isTop = useCallback(() => isTopWindow(win.current.id), []);
  return { z, raise, isTop };
}
