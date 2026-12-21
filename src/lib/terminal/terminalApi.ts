import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";

/** The terminal is a desktop-only feature (Part XIV §14.1): Tauri, and not Android/iOS. */
export const terminalSupported = (): boolean => isTauri() && !isMobileOs();

export interface ShellInfo { id: string; name: string; path: string; kind: "shell" | "runtime" }
export interface ToolInfo { id: string; name: string; path: string; version: string | null }
export interface DirEntryInfo { name: string; is_dir: boolean; size: number | null }
export interface DirListing { path: string; parent: string | null; entries: DirEntryInfo[]; truncated: boolean }
export interface RootInfo { name: string; path: string }
export interface OutputEvent { id: number; stream: "stdout" | "stderr"; data: string }
export interface ExitEvent { id: number; code: number | null }

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!terminalSupported()) throw new Error("The terminal is only available in the desktop app.");
  const { invoke: inv } = await import("@tauri-apps/api/core");
  return inv<T>(cmd, args);
}

export const listShells = () => invoke<ShellInfo[]>("terminal_shells");
export const listTools = () => invoke<ToolInfo[]>("terminal_tools");
export const spawnShell = (shell: string, cwd?: string) => invoke<number>("terminal_spawn", { shell, cwd: cwd ?? null });
export const writeShell = (id: number, data: string) => invoke<void>("terminal_write", { id, data });
/** Lists any folder on this computer (the real OS filesystem — not limited to BlackMusic's own folders). No path = the home folder. */
export const listDir = (path?: string | null) => invoke<DirListing>("terminal_list_dir", { path: path ?? null });
/** Drives (Windows) or mount points (macOS/Linux). */
export const listRoots = () => invoke<RootInfo[]>("terminal_roots");
export const killShell = (id: number) => invoke<void>("terminal_kill", { id });

/** Subscribes to process output / exit. Returns an unsubscribe function. */
export async function listenTerminal(onOutput: (e: OutputEvent) => void, onExit: (e: ExitEvent) => void): Promise<() => void> {
  if (!terminalSupported()) return () => undefined;
  const { listen } = await import("@tauri-apps/api/event");
  const a = await listen<OutputEvent>("terminal://output", (e) => onOutput(e.payload));
  const b = await listen<ExitEvent>("terminal://exit", (e) => onExit(e.payload));
  return () => { a(); b(); };
}
