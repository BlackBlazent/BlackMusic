# Browser tests (Playwright / headless Chromium) — recipes, not wired into CI yet

These were run during development against the REAL runtime modules and are the evidence behind "sandbox isolation verified".
Paths inside the scripts point at the authoring machine (`/home/claude/work/...`) — adapt them before reuse.

1. **sandbox-isolation.py** — loads `src/lib/ravensyntha/sandbox.ts` (compiled to ESM) in Chromium, runs a hostile extension and prints what was blocked
   (fetch, XHR, parent DOM, localStorage, IndexedDB, eval, new Function, Worker, Image, nested iframe, window.open) and what worked (RPC, denial, frozen API,
   lifecycle, commands, kill).
2. **extension-lifecycle.py** — end-to-end: pack a `.raven` with `packages/ravensyntha`, install through `ExtensionManager` (IndexedDB backend), activate, UI,
   events, actions, CLI, kill, re-enable, system off/on, disable-all, reload-from-storage, remove, hostile installs rejected.
3. **tsconfig.runtime.json** — compiles `src/lib/ravensyntha/manager.ts` with the `@/` alias to ESM. After `tsc -p`, rewrite the compiled imports to relative `.js` paths
   (a 15-line regex pass) and stub `@/lib/platform` and `@/lib/useIsMobile` (`isTauri = () => false`, `isMobileOs = () => false`).
   Ignore the one expected error about `@tauri-apps/api/core` (only used on the desktop store path).

Suggested next step: wire these into `tests/` with a small harness that does the compile + alias rewrite for you.
