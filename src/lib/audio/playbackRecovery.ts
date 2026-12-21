/**
 * 3.1.0 — Playback diagnosis & intelligent recovery (spec 5.1 / 5.2). Pure logic, no React, so it can be reasoned about and tested alone.
 *
 * What the investigation of PlaybackContext found (the "code 3" family of failures):
 *  1. `onError` treated EVERY <audio> error as fatal, including the benign ones the engine causes itself — clearing the element
 *     (`removeAttribute("src"); load()`, used when switching to Spotify) fires MEDIA_ERR_SRC_NOT_SUPPORTED on an EMPTY source.
 *  2. A real decode / network error stopped the player and waited for the user to pick another track — no retry, no skip.
 *  3. Local files are read into one Blob. A truncated or VBR-mis-tagged file, or a blob the WebView dropped under memory pressure
 *     (mobile), either errors with code 3 mid-track or fires `ended` long before the real end — and `ended` auto-advanced as if finished.
 *  4. Nothing stopped two "next" triggers (ended + error, or error twice) from landing on the same track.
 *  5. `.aac` was served as audio/mp4, which some decoders reject (code 4 / code 3).
 *
 * This module decides WHAT to do after a failure. PlaybackContext does it. Rules (spec 5.2): bounded attempts, no repeated
 * notifications, playlist order preserved, user pause/stop respected, temporary buffering never skips (only the `error` event and a
 * clearly-truncated `ended` get here), unsupported media is skipped without pointless retries.
 */

export type MediaFailureKind = "ignore" | "network" | "decode" | "source" | "unsupported" | "unknown";
export type SourceKind = "local" | "remote";

export interface FailureSnapshot {
  trackId: string;
  title: string;
  /** MediaError.code (1 aborted · 2 network · 3 decode · 4 source not supported) — 0 for a truncated `ended`. */
  code: number;
  message: string;
  position: number;
  duration: number;
  readyState: number;
  networkState: number;
  hasSource: boolean;
  source: SourceKind;
  /** Lower-case extension for local files ("" when unknown). */
  extension: string;
  truncated: boolean;
}

export type RecoveryStep =
  | { action: "ignore" }
  | { action: "resume"; startAt: number; note: string }
  | { action: "restart"; note: string }
  | { action: "skip"; reason: string }
  | { action: "stop"; reason: string };

/** Containers the shared <audio> engine cannot decode on any WebView we ship — fail fast instead of "retrying". */
const UNSUPPORTED_EXTENSIONS = new Set(["wma", "ape", "wv", "dsf", "dff", "mpc", "tta", "ra", "rm"]);

export const MAX_ATTEMPTS_PER_TRACK = 2;
/** After this many tracks in a row fail with no healthy playback between them, stop instead of burning through the queue. */
export const MAX_CONSECUTIVE_FAILED_TRACKS = 5;
/** A reloaded track counts as healthy once it has played this many seconds past where it was reloaded. */
export const HEALTHY_AFTER_SECONDS = 3;

export function classify(s: FailureSnapshot): MediaFailureKind {
  // The engine clearing its own element, or a load superseded by the next one — not a track problem.
  if (!s.hasSource) return "ignore";
  if (s.code === 1) return "ignore";
  if (s.extension && UNSUPPORTED_EXTENSIONS.has(s.extension)) return "unsupported";
  // Code 4 is "source not supported" — but on a blob/stream it is just as often a stale (revoked) or half-loaded source, so it gets ONE fresh-source
  // attempt before being treated as unsupported. (Desktop reports code 4, mobile reports code 3 — different engines, different causes.)
  if (s.code === 4) return "source";
  if (s.code === 2) return "network";
  if (s.code === 3 || s.truncated) return "decode";
  return "unknown";
}

/** `ended` that fired far from the real end of a local file (tag duration vs where it stopped) — a truncated/mis-tagged decode, not a finish. */
export function isTruncatedEnd(tagDuration: number, position: number, source: SourceKind): boolean {
  if (source !== "local") return false;
  if (!Number.isFinite(tagDuration) || tagDuration <= 0 || position <= 0) return false;
  const missing = tagDuration - position;
  return missing > Math.max(8, tagDuration * 0.04);
}

export const REASONS: Record<MediaFailureKind, string> = {
  ignore: "",
  network: "the source stopped responding",
  decode: "the file couldn't be decoded to the end",
  source: "the audio source couldn't be opened",
  unsupported: "this audio format isn't supported on this device",
  unknown: "an unknown playback error",
};

export class PlaybackRecovery {
  private attempts = new Map<string, number>();
  private failedIds = new Set<string>();
  private notified = new Set<string>();
  private consecutiveFailedTracks = 0;
  private healthyAfter: { trackId: string; position: number } | null = null;

  /** A fresh, user-driven load of a track gives it a clean slate (manual replays are never blocked by an old failure). */
  beginUserLoad(trackId: string): void {
    this.attempts.delete(trackId);
    this.failedIds.delete(trackId);
    for (const key of this.notified) if (key.startsWith(`${trackId}:`)) this.notified.delete(key);
    this.healthyAfter = null;
  }

  /** Tracks that already failed this session — the "next playable track" search steps over them. */
  hasFailed(trackId: string): boolean {
    return this.failedIds.has(trackId);
  }

  /** Decide what to do about a failure. Never loops: every branch either spends one of MAX_ATTEMPTS_PER_TRACK or leaves the track. */
  plan(s: FailureSnapshot): RecoveryStep {
    const kind = classify(s);
    if (kind === "ignore") return { action: "ignore" };

    if (kind === "unsupported") return this.giveUp(s, REASONS.unsupported);

    const used = this.attempts.get(s.trackId) ?? 0;
    const budget = kind === "source" ? 1 : MAX_ATTEMPTS_PER_TRACK;
    // A file that ends early is retried once; if it ends early again it is simply shorter than its tags claim — accept it as finished
    // (no failure record, no notification) and let normal advance carry on.
    if (s.truncated && used >= 1) {
      this.attempts.delete(s.trackId);
      return { action: "ignore" };
    }
    if (used >= budget) return this.giveUp(s, kind === "source" ? REASONS.unsupported : REASONS[kind]);
    this.attempts.set(s.trackId, used + 1);

    if (kind === "source") {
      // A fresh source from the start — never resume into a source that could not even be opened.
      this.healthyAfter = { trackId: s.trackId, position: 0 };
      return { action: "restart", note: "re-opened the source" };
    }
    if (used === 0) {
      // Attempt 1 — reload the same source and carry on a moment after where it broke (a corrupt frame would break again exactly there).
      const startAt = s.position > 1 ? s.position + (kind === "decode" ? 0.75 : 0) : 0;
      this.healthyAfter = { trackId: s.trackId, position: startAt };
      return { action: "resume", startAt, note: "reloaded" };
    }
    // Attempt 2 — full reset: new source, from the beginning.
    this.healthyAfter = { trackId: s.trackId, position: 0 };
    return { action: "restart", note: "restarted from the beginning" };
  }

  private giveUp(s: FailureSnapshot, reason: string): RecoveryStep {
    this.failedIds.add(s.trackId);
    this.attempts.delete(s.trackId);
    this.healthyAfter = null;
    this.consecutiveFailedTracks += 1;
    if (this.consecutiveFailedTracks >= MAX_CONSECUTIVE_FAILED_TRACKS) {
      return { action: "stop", reason: `${this.consecutiveFailedTracks} tracks in a row couldn't be played, so playback was paused` };
    }
    return { action: "skip", reason };
  }

  /** Feed playback progress; returns true once a recovered track has played long enough to wipe its failure record. */
  noteProgress(trackId: string, position: number): boolean {
    const h = this.healthyAfter;
    if (!h || h.trackId !== trackId) return false;
    if (position >= h.position + HEALTHY_AFTER_SECONDS) {
      this.healthyAfter = null;
      this.attempts.delete(trackId);
      this.consecutiveFailedTracks = 0;
      return true;
    }
    return false;
  }

  /** A track that simply plays normally also ends any failure streak. */
  noteHealthyPlayback(): void {
    if (!this.healthyAfter) this.consecutiveFailedTracks = 0;
  }

  /** At most one user-visible notification per track + failure kind (spec: no repeated notifications for the same failure). */
  shouldNotify(trackId: string, kind: string): boolean {
    const key = `${trackId}:${kind}`;
    if (this.notified.has(key)) return false;
    this.notified.add(key);
    if (this.notified.size > 200) this.notified.clear();
    return true;
  }

  reset(): void {
    this.attempts.clear();
    this.failedIds.clear();
    this.notified.clear();
    this.consecutiveFailedTracks = 0;
    this.healthyAfter = null;
  }
}

export function extensionOfPath(path: string | undefined): string {
  if (!path) return "";
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
}

/** Last failures with everything needed to tell the causes apart (spec 19.4). Kept in memory; readable from the console as `__bmPlaybackDiagnostics()`. */
export interface DiagnosticEntry extends FailureSnapshot {
  at: number;
  kind: MediaFailureKind;
  step: string;
  canPlayType: string;
  platform: string;
}
const diagnostics: DiagnosticEntry[] = [];
export function recordDiagnostic(entry: DiagnosticEntry): void {
  diagnostics.push(entry);
  if (diagnostics.length > 25) diagnostics.shift();
  if (typeof window !== "undefined") (window as unknown as { __bmPlaybackDiagnostics?: () => DiagnosticEntry[] }).__bmPlaybackDiagnostics = () => diagnostics.slice();
}
