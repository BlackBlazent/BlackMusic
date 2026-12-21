/**
 * 3.1.0 (19.2) — persisted offline login state.
 *
 * A signed-in user must not be bounced to Login/Signup just because the device is offline at start-up (supabase-js can't refresh an expired
 * access token without network, so getSession() comes back empty). We keep a NON-SECRET marker — who was signed in and when the server last
 * verified them — and use it to restore the signed-in UI offline. It never contains a password, access token or refresh token; the real
 * session stays exactly where the existing auth client keeps it. An offline-restored session is always labelled as such, never as freshly
 * verified, and is re-validated through the normal provider the moment connectivity returns.
 */
export interface MarkerUser {
  id: string;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  provider: string;
}

export interface OfflineMarker {
  v: 1;
  user: MarkerUser;
  /** Epoch ms of the last time the server actually confirmed this session. */
  lastVerifiedAt: number;
}

export const OFFLINE_MARKER_KEY = "blackmusic:auth:offlineMarker:v1";
/** How long an offline restoration is honoured without a server check. Past it, sign-in is required once online. */
export const MAX_OFFLINE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionState = "verified" | "offline-restored" | "signed-out";

interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

const defaultStorage = (): StorageLike | null => {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
};

export function saveMarker(user: MarkerUser, now = Date.now(), storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  const marker: OfflineMarker = { v: 1, user: { id: user.id, email: user.email, fullName: user.fullName, avatarUrl: user.avatarUrl, provider: user.provider }, lastVerifiedAt: now };
  try { storage.setItem(OFFLINE_MARKER_KEY, JSON.stringify(marker)); } catch { /* quota / private mode — offline restore just won't be available */ }
}

export function loadMarker(storage: StorageLike | null = defaultStorage()): OfflineMarker | null {
  if (!storage) return null;
  try {
    const m = JSON.parse(storage.getItem(OFFLINE_MARKER_KEY) ?? "null");
    if (!m || m.v !== 1 || typeof m.user?.id !== "string" || typeof m.lastVerifiedAt !== "number") return null;
    return m as OfflineMarker;
  } catch {
    return null;
  }
}

export function clearMarker(storage: StorageLike | null = defaultStorage()): void {
  try { storage?.removeItem(OFFLINE_MARKER_KEY); } catch { /* ignore */ }
}

export const isMarkerFresh = (m: OfflineMarker, now = Date.now()): boolean => now - m.lastVerifiedAt <= MAX_OFFLINE_AGE_MS && m.lastVerifiedAt <= now + 60_000;

interface ErrLike { message?: string; name?: string; status?: number; code?: string }

/** The failure is "couldn't reach the server" — NOT a verdict about the session. */
export function isNetworkError(err: ErrLike | null | undefined): boolean {
  if (!err) return false;
  if (err.name === "AuthRetryableFetchError") return true;
  if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504) return true;
  return /failed to fetch|network ?error|networkrequestfailed|load failed|timed? ?out|offline|fetch failed/i.test(err.message ?? "");
}

/** The server said this session is over (revoked, expired beyond refresh, user deleted). */
export function isSessionRevoked(err: ErrLike | null | undefined): boolean {
  if (!err || isNetworkError(err)) return false;
  if (err.status === 400 || err.status === 401 || err.status === 403) return true;
  if (["refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired", "invalid_grant", "bad_jwt", "user_not_found"].includes(err.code ?? "")) return true;
  return /invalid refresh token|refresh token (not found|already used)|session.*(expired|revoked|not found)|jwt expired/i.test(err.message ?? "");
}

export type StartupDecision =
  | { kind: "verified" }
  | { kind: "offline-restored"; marker: OfflineMarker }
  | { kind: "signed-out"; expired: boolean };

/**
 * Decide what start-up shows, given what getSession() returned. Pure so every branch can be tested.
 *  - a real session → verified;
 *  - no session, but the server just couldn't be reached (or the device reports offline) and a fresh marker exists → offline-restored;
 *  - the server rejected the session → signed out, and say so (expired = true) if the user had been signed in.
 */
export function decideStartup(input: { hasSession: boolean; error: ErrLike | null; online: boolean; marker: OfflineMarker | null; now?: number }): StartupDecision {
  if (input.hasSession) return { kind: "verified" };
  const { marker, error } = input;
  const unreachable = !input.online || isNetworkError(error);
  if (marker && unreachable && isMarkerFresh(marker, input.now)) return { kind: "offline-restored", marker };
  return { kind: "signed-out", expired: Boolean(marker) };
}
