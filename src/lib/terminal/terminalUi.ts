import { useSyncExternalStore } from "react";

/**
 * 3.1.0 (Part XIV) — tiny shared store for the terminal's open/closed state, height and session count, so the footer ("Terminal: N sessions")
 * and the Playground panel stay in step without a provider. Height and open state persist across launches.
 */
export interface TerminalUiState { open: boolean; height: number; sessions: number }

const KEY = "blackmusic:terminalUi:v1";
export const MIN_HEIGHT = 160;
export const MAX_HEIGHT = 640;
const DEFAULT: TerminalUiState = { open: false, height: 260, sessions: 1 };

let state: TerminalUiState | null = null;
const listeners = new Set<() => void>();

function load(): TerminalUiState {
  if (state) return state;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    state = {
      open: raw?.open === true,
      height: Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number(raw?.height) || DEFAULT.height)),
      sessions: 1,
    };
  } catch {
    state = { ...DEFAULT };
  }
  return state;
}

export function setTerminalUi(patch: Partial<TerminalUiState>): void {
  const next = { ...load(), ...patch };
  next.height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, next.height));
  if (next.open === load().open && next.height === load().height && next.sessions === load().sessions) return;
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify({ open: next.open, height: next.height })); } catch { /* ignore */ }
  for (const l of listeners) l();
}

export function useTerminalUi(): TerminalUiState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, load, () => DEFAULT);
}
