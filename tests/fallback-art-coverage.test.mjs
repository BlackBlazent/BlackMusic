// "The fallback art is for everything, no exception": every place that shows track/playlist/folder art must go through <FallbackArt>.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const r = (p) => readFileSync(p, "utf8");

const mustUse = [
  "src/pages/online/ShelfRow.tsx", "src/pages/online/OnlinePlaylistsSection.tsx", "src/pages/online/Online.tsx",
  "src/pages/search/SearchResults.tsx", "src/pages/library/Library.tsx", "src/pages/folder/SubfolderStrip.tsx", "src/pages/folder/Folder.tsx",
  "src/pages/home/Home.tsx", "src/pages/local/Local.tsx", "src/pages/playground/QueueStrip.tsx", "src/pages/playground/QueueWindow.tsx",
  "src/app/layout/GlobalPlaybackBar.tsx", "src/app/layout/PlaygroundFooter.tsx", "src/pip/PipApp.tsx", "src/pages/playground/Playground.tsx",
];
for (const f of mustUse) assert.match(r(f), /<FallbackArt\b/, `${f} must render <FallbackArt>`);

// Playground stage (desktop AND mobile): album art when there is one; otherwise the fallback art.
const stage = r("src/pages/playground/Playground.tsx");
const block = stage.slice(stage.indexOf("playground__stage-art"), stage.indexOf("playground__stage-status"));
assert.ok(block.indexOf("currentTrack?.artworkUrl") < block.indexOf("<FallbackArt"), "album art first, then fallback art");
assert.ok(!/isMobileOs\(\)/.test(block), "the stage fallback art is not limited to desktop");
// Screensaver backdrop falls back too
assert.match(r("src/app/layout/Screensaver.tsx"), /fallbackArtSrc/);
console.log("✓ fallback-art-coverage.test.mjs — every art slot has the fallback");
