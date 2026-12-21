/**
 * 3.1.0 — a small, dependency-free request limiter for yt-dlp calls to third-party services (desktop). Calls run ONE AT A TIME, are
 * spaced apart, are capped per minute, and when a service pushes back (HTTP 429, "sign in to confirm you're not a bot", …) the whole
 * queue pauses for a cool-down instead of hammering the service and getting the user's IP blocked. Clock and sleep are injectable for tests.
 */
export interface LimiterConfig { minIntervalMs: number; maxPerMinute: number; cooldownMs: number }

export class ThrottledError extends Error {
  readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) { super(message); this.name = "ThrottledError"; this.retryAfterMs = retryAfterMs; }
}

/** Does this error text look like the service telling us to slow down / that we're being blocked? */
export function isBlockSignal(message: string): boolean {
  return /\b429\b|too many requests|rate.?limit|temporarily (blocked|unavailable)|sign in to confirm|not a bot|captcha|unusual traffic/i.test(message);
}

export function createRateLimiter(opts: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const starts: number[] = [];
  let pausedUntil = 0;
  let chain: Promise<unknown> = Promise.resolve();

  async function turn<T>(fn: () => Promise<T>, cfg: LimiterConfig): Promise<T> {
    for (;;) {
      const t = now();
      while (starts.length && t - starts[0] >= 60_000) starts.shift();
      const waits = [
        pausedUntil - t,
        starts.length ? starts[starts.length - 1] + cfg.minIntervalMs - t : 0,
        starts.length >= cfg.maxPerMinute ? starts[0] + 60_000 - t : 0,
      ];
      const wait = Math.max(0, ...waits);
      if (wait <= 0) break;
      await sleep(wait);
    }
    starts.push(now());
    try {
      return await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isBlockSignal(msg)) {
        pausedUntil = now() + cfg.cooldownMs;
        throw new ThrottledError(`The service is asking BlackMusic to slow down. Online access is paused for ${Math.round(cfg.cooldownMs / 1000)} seconds to avoid a block.`, cfg.cooldownMs);
      }
      throw e;
    }
  }

  return {
    /** Queue `fn`; resolves with its result once it has had its turn. Errors from `fn` are passed through (block signals become ThrottledError). */
    run<T>(fn: () => Promise<T>, cfg: LimiterConfig): Promise<T> {
      const next = chain.then(() => turn(fn, cfg), () => turn(fn, cfg));
      chain = next.catch(() => undefined);
      return next;
    },
    /** Epoch ms until which the limiter is paused after a block signal (0 = not paused). */
    pausedUntil: () => pausedUntil,
  };
}
