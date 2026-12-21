// Extensions on the Playground are ICONS that open a popup — never inline panels; CLI extensions are listed in the terminal's Extensions tab.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const r = (p) => readFileSync(p, "utf8");

const row = r("src/pages/playground/PlaygroundExtensions.tsx");
assert.ok(!/<ExtensionArea/.test(row), "no extension UI is drawn inline in the Playground row");
assert.match(row, /<ExtensionPopup/); assert.match(row, /className="pgx__tile"/); assert.match(row, /entryModes\.includes\("ui"\)/, "CLI-only extensions don't get a tile");
const css = r("src/pages/playground/PlaygroundExtensions.css");
assert.match(css, /\.pgx__tile \{[^}]*flex: 0 0 74px/, "compact tiles");
assert.ok(!/minmax\(240px/.test(css), "the old oversized card grid is gone");
const popup = r("src/app/extensions/ExtensionPopup.tsx");
assert.match(popup, /<FloatingWindow/, "popups use the reusable global window, not their own modal"); assert.ok(!/<Modal/.test(popup));
assert.match(popup, /resizable/); assert.match(popup, /closeOnEscape/); assert.match(popup, /focusToken=/); assert.match(popup, /ExtensionUiNode/);
// several popups can be open at once; the icon brings an open one forward
assert.match(row, /openIds/); assert.match(row, /popups\.map/); assert.match(row, /focusToken=\{focus\[/);
// reusable window: drag + resize + minimize + central stacking (no scattered z-index)
const win = r("src/app/overlay/FloatingWindow.tsx");
for (const needle of ["useWindowStacking", "bm-window__grip", "setMinimized", "onPointerDownCapture={raise}", "resizable", "focusToken", "closeOnEscape"]) assert.ok(win.includes(needle), `FloatingWindow has ${needle}`);
assert.ok(!/zIndex:\s*\d/.test(win + popup), "no hard-coded z-index");
assert.match(r("src/lib/useWindowStacking.ts"), /registerWindow[\s\S]*raiseWindow[\s\S]*isTopWindow/);
// Interfaces never render on other pages (the Local-page bug): AppShell draws no container area and the manager refuses one
assert.ok(!/<ExtensionArea area="container"/.test(r("src/app/layout/AppShell.tsx")), "AppShell draws no extension container UI");
assert.match(r("src/lib/ravensyntha/manager.ts"), /area === "container" && page !== undefined && page !== "playground"/);
assert.deepEqual(JSON.parse(r("extensions/music-recognition/manifest.json")).targets, ["playground"]);
const term = r("src/pages/playground/TerminalPanel.tsx");
const tab = term.slice(term.indexOf("function ExtensionsTab"));
assert.match(tab, /entryModes\.includes\("cli"\)/); assert.match(tab, /manifest\.cli\?\.commands/); assert.match(tab, /Command-line extensions/);
console.log("✓ extension-ui-placement.test.mjs — icon strip + popup, CLI extensions in the terminal");
