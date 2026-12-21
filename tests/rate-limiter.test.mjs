import assert from "node:assert/strict";
import { createRateLimiter, isBlockSignal, ThrottledError } from "../.build/rateLimiter.mjs";

const clock = () => { let t = 1_000_000; return { now: () => t, sleep: async (ms) => { t += ms; }, advance: (ms) => { t += ms; } }; };
const cfg = { minIntervalMs: 2000, maxPerMinute: 3, cooldownMs: 90_000 };

// spacing: calls never start closer together than minIntervalMs, and run one at a time
{
  const c = clock(); const lim = createRateLimiter({ now: c.now, sleep: c.sleep });
  const starts = []; let running = 0, maxRunning = 0;
  const job = () => async () => { starts.push(c.now()); running++; maxRunning = Math.max(maxRunning, running); await Promise.resolve(); running--; return "ok"; };
  await Promise.all([lim.run(job(), cfg), lim.run(job(), cfg)]);
  assert.equal(maxRunning, 1);
  assert.ok(starts[1] - starts[0] >= 2000, "spaced by the minimum interval");
}
// per-minute cap: the 4th call in a minute waits for the first to leave the window
{
  const c = clock(); const lim = createRateLimiter({ now: c.now, sleep: c.sleep });
  const starts = [];
  for (let i = 0; i < 4; i++) await lim.run(async () => { starts.push(c.now()); }, cfg);
  assert.ok(starts[3] - starts[0] >= 60_000, "4th call waits until 60 s after the 1st");
}
// block signal: pauses the whole queue and reports it honestly; later calls wait out the cool-down
{
  const c = clock(); const lim = createRateLimiter({ now: c.now, sleep: c.sleep });
  await assert.rejects(lim.run(async () => { throw new Error("ERROR: HTTP Error 429: Too Many Requests"); }, cfg), (e) => e instanceof ThrottledError && /slow down/.test(e.message));
  assert.ok(lim.pausedUntil() > c.now());
  const before = c.now();
  await lim.run(async () => "after", cfg);
  assert.ok(c.now() - before >= 89_000, "next call waits for the cool-down");
}
// ordinary failures pass through untouched and don't pause anything
{
  const c = clock(); const lim = createRateLimiter({ now: c.now, sleep: c.sleep });
  await assert.rejects(lim.run(async () => { throw new Error("Unsupported URL"); }, cfg), /Unsupported URL/);
  assert.equal(lim.pausedUntil(), 0);
}
assert.ok(isBlockSignal("Sign in to confirm you’re not a bot") && isBlockSignal("rate limit exceeded") && !isBlockSignal("Video unavailable"));
console.log("✓ rate-limiter.test.mjs — spacing, per-minute cap, cool-down");
