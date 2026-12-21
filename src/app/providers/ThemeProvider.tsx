import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getPreference, setPreference } from "@/lib/preferencesStore";
import {
  DEFAULT_APPEARANCE, ENGINE_VARS, normalizeAppearance, resolveAppearance,
  type Appearance, type IdentitySelection, type ResolvedAppearance, type ResolvedTheme, type SkinSelection, type UiMode,
} from "@/lib/appearance/appearance";

/** The resolved light/dark the rest of the app already understands (unchanged public type). */
export type Theme = ResolvedTheme;

interface ThemeContextValue {
  /** Resolved theme — "system" has already been turned into dark or light. */
  theme: Theme;
  /** Back-compatible: sets the UI mode to an explicit dark/light. */
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  /** 3.1.0 Appearance Engine — three independent dimensions. */
  mode: UiMode;
  identity: IdentitySelection;
  skin: SkinSelection;
  setMode: (mode: UiMode) => void;
  setIdentity: (identity: IdentitySelection) => void;
  setSkin: (skin: SkinSelection) => void;
  /** Temporarily show a combination (hover/focus on a preview card) without saving it. Pass null to return to the saved one. */
  previewAppearance: (partial: Partial<Appearance> | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const LEGACY_KEY = "blackmusic:theme";
const APPEARANCE_KEY = "blackmusic:appearance:v1";
const systemDark = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;

/** Writes one resolved appearance onto <html>. Clears every engine token first so switching to None leaves nothing behind. */
function applyToDom(r: ResolvedAppearance): void {
  const root = document.documentElement;
  root.setAttribute("data-theme", r.theme);
  if (r.identity === "none") root.removeAttribute("data-identity");
  else root.setAttribute("data-identity", r.identity);
  if (r.skin === "none") root.removeAttribute("data-skin");
  else root.setAttribute("data-skin", r.skin);
  for (const v of ENGINE_VARS) root.style.removeProperty(v);
  for (const [k, v] of Object.entries(r.vars)) root.style.setProperty(k, v);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance>(DEFAULT_APPEARANCE);
  const [ready, setReady] = useState(false);
  const [prefersDark, setPrefersDark] = useState(systemDark);
  const previewing = useRef<Partial<Appearance> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await getPreference<Partial<Appearance> | null>(APPEARANCE_KEY, null);
      // Migration: 3.0.0 only stored "dark" | "light" under the old key.
      const legacy = stored ? null : await getPreference<string>(LEGACY_KEY, "dark");
      if (cancelled) return;
      setAppearance(normalizeAppearance(stored ?? { mode: legacy }));
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, []);

  // "System" follows the OS live.
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setPrefersDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const resolved = useMemo(() => resolveAppearance(appearance, prefersDark), [appearance, prefersDark]);

  useEffect(() => {
    // While a preview card is hovered the DOM shows the preview; the committed appearance is re-applied when it ends.
    if (previewing.current) applyToDom(resolveAppearance({ ...appearance, ...previewing.current }, prefersDark));
    else applyToDom(resolved);
  }, [resolved, appearance, prefersDark]);

  const commit = useCallback((patch: Partial<Appearance>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch }; // each dimension changes independently — the others are preserved
      void setPreference(APPEARANCE_KEY, next);
      void setPreference(LEGACY_KEY, resolveAppearance(next, systemDark()).theme); // keeps the legacy key meaningful for older readers
      return next;
    });
  }, []);

  const previewAppearance = useCallback((partial: Partial<Appearance> | null) => {
    previewing.current = partial;
    applyToDom(resolveAppearance(partial ? { ...appearance, ...partial } : appearance, prefersDark));
  }, [appearance, prefersDark]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: resolved.theme,
      setTheme: (t) => commit({ mode: t }),
      toggleTheme: () => commit({ mode: resolved.theme === "dark" ? "light" : "dark" }),
      mode: appearance.mode,
      identity: appearance.identity,
      skin: appearance.skin,
      setMode: (mode) => commit({ mode }),
      setIdentity: (identity) => { previewing.current = null; commit({ identity }); },
      setSkin: (skin) => { previewing.current = null; commit({ skin }); },
      previewAppearance,
    }),
    [resolved.theme, appearance, commit, previewAppearance],
  );

  // Avoid a flash of the wrong theme while the persisted value loads.
  if (!ready) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}
