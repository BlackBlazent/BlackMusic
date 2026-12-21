// Smart no-key workflow (desktop): auto fallback to public sources, a "Force access" prompt when the access setting is off,
// the service's own key always wins, nothing technical in the user-facing wording, and never on mobile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const r = (p) => readFileSync(p, "utf8");

const services = r("src/app/context/ServicesContext.tsx");
assert.match(services, /if \(ytdlpAccessSupported\(\)\) \{\s*if \(ytdlpAccessEnabled\(\)\) \{/, "no key + access on → connect automatically");
assert.match(services, /kind: "force-service"/, "no key + access off → prompt with a Force action");
assert.match(services, /const forceConnect = \(id: string\) => \{\s*if \(!ytdlpAccessSupported\(\)\) return;/, "force is desktop-only");
assert.match(services, /isSpotifyConnected\(\)\)\) \{\s*push\("Spotify sign-in"/, "Spotify keeps its sign-in and offers Force as an alternative");

const registry = r("src/lib/services/serviceRegistry.ts");
const own = registry.indexOf("client.fetchTracks(keys, limit)"), pub = registry.indexOf("browseViaYtdlp(serviceId, undefined, limit)");
assert.ok(pub > 0 && own > 0 && pub < own, "the key check comes first: public fallback only when not configured, own API otherwise");
assert.match(registry, /if \(!client\.isConfigured\(keys\)\) \{[\s\S]{0,200}browseViaYtdlp/);

assert.match(r("src/app/layout/NotificationsPopover.tsx"), /force-service[\s\S]*Force access/);
assert.match(r("src/app/context/NotificationsContext.tsx"), /kind: "force-service"/);
assert.match(r("src/lib/services/ytdlpBrowse.ts"), /if \(!ytdlpAccessEnabled\(\)\) return null;/, "off or mobile → null");
assert.match(r("src/lib/services/ytdlpAccess.ts"), /isTauri\(\) && !isMobileOs\(\)/, "desktop only");

for (const f of ["src/pages/online/Online.tsx", "src/app/context/ServicesContext.tsx", "src/app/layout/NotificationsPopover.tsx", "src/app/context/PlaybackContext.tsx", "src/lib/services/sourceResolution.ts"]) {
  const visible = r(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/import |\bconsole\./.test(l)).join("\n");
  const strings = [...visible.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1|>([^<>{}]+)</g)].map((m) => m[2] ?? m[3] ?? "").join("\n");
  assert.ok(!/yt-dlp/i.test(strings), `${f}: no tool names in user-facing text`);
}
console.log("✓ online-no-key-flow.test.mjs — auto fallback, Force prompt, key wins, desktop only, neutral wording");
