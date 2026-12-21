// Part XIV: the terminal lives in the app FOOTER (resize bar → horizontal Up Next → terminal) — never under the Playground film strip —
// and its Files tab browses the real OS filesystem, not Tauri's BlackMusic-only file scope.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const r = (p) => readFileSync(p, "utf8");
const playground = r("src/pages/playground/Playground.tsx");
assert.ok(!/TerminalDock|<TerminalPanel/.test(playground), "the Playground page must not render the terminal");
assert.ok(!existsSync("src/pages/playground/TerminalDock.tsx"), "the old under-the-film-strip dock is gone");

const shell = r("src/app/layout/AppShell.tsx");
assert.match(shell, /onPlayground && !mobile && <PlaygroundFooter \/>/, "AppShell renders the Playground footer on desktop Playground");
assert.match(shell, /!onPlayground && <GlobalPlaybackBar \/>/, "Global Playback stays hidden on the Playground");

const footer = r("src/app/layout/PlaygroundFooter.tsx");
const order = ["pgf__resize", "pgf__queue", "pgf__terminal"].map((c) => footer.indexOf(`"${c}"`) >= 0 ? footer.indexOf(`"${c}"`) : footer.indexOf(c));
assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], "order is resize bar → queue → terminal");
assert.match(footer, /<TerminalPanel/, "the footer hosts the terminal");
assert.match(r("src/app/layout/PlaygroundFooter.css"), /\.pgf__strip \{[^}]*overflow-x: auto/, "Up Next scrolls horizontally in the Playground footer");

const panel = r("src/pages/playground/TerminalPanel.tsx");
const files = panel.slice(panel.indexOf("function FilesTab"), panel.indexOf("function ExtensionsTab"));
assert.ok(!/plugin-fs|readDir/.test(files), "Files tab must not use the scoped fs plugin");
assert.match(files, /listDir\(/); assert.match(files, /listRoots\(/);
assert.ok(!/[\u{1F4C1}\u{1F4C4}]/u.test(files), "no emoji icons");
const rs = r("src-tauri/src/terminal.rs"), lib = r("src-tauri/src/lib.rs");
for (const c of ["terminal_list_dir", "terminal_roots"]) { assert.ok(rs.includes(`fn ${c}`) && lib.includes(`terminal::${c}`), `${c} defined and registered`); }
console.log("✓ terminal-placement.test.mjs — footer placement + real filesystem browsing");
