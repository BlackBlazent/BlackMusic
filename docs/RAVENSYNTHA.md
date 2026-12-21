# RavenSyntha — BlackMusic's extension system

RavenSyntha lets people add features to BlackMusic **without** giving those features the keys to the app. An extension is a small package that runs in a locked sandbox and can only use the hooks it declares and the user approves. This page covers the architecture, the package format, the install flow and the limits. The per-hook reference is generated from the code: [`RAVENSYNTHA_HOOKS.md`](./RAVENSYNTHA_HOOKS.md).

## Architecture

```
extension (sandboxed iframe)  →  `create` API  →  Hook Portal  →  permission validation  →  HostBridge  →  BlackMusic services
```

| Piece | File |
|---|---|
| Manifest model + validator (trust boundary for packages) | `src/lib/ravensyntha/manifest.ts` |
| Hardened ZIP reader (path traversal, zip-bomb, encryption, size limits) | `src/lib/ravensyntha/zip.ts` |
| SVG icon validator | `src/lib/ravensyntha/svg.ts` |
| Hook Portal: the only surface an extension can reach | `src/lib/ravensyntha/hooks.ts` |
| Sandbox (iframe `sandbox="allow-scripts"` + CSP `default-src 'none'`) | `src/lib/ravensyntha/sandbox.ts` |
| Lifecycle manager: install / enable / activate / kill / update / remove | `src/lib/ravensyntha/manager.ts` |
| Storage (desktop: app-data folder via Rust; mobile/browser: IndexedDB) | `src/lib/ravensyntha/store.ts`, `src-tauri/src/extensions.rs` |
| HostBridge wiring to real app state | `src/app/context/ExtensionsContext.tsx` |
| Declarative UI renderer | `src/app/extensions/ExtensionUi.tsx` |
| Install + permission review | `src/app/extensions/ExtensionInstall.tsx` |
| Management (Settings → Extensions) | `src/pages/settings/ExtensionsSettings.tsx` |
| Playground "Extensions" row + "+" drop-up | `src/pages/playground/PlaygroundExtensions.tsx` |
| Generator / packer CLI | `packages/ravensyntha/` |

### Why a sandboxed iframe
Each extension runs in its own `<iframe sandbox="allow-scripts" srcdoc>`: **no** `allow-same-origin`, so it has an opaque origin and cannot reach the app's DOM, storage, cookies, IndexedDB or Tauri APIs; and a meta CSP of `default-src 'none'` makes the browser itself refuse `fetch`/XHR/WebSocket, workers, nested frames, images, forms and `eval`. These were verified in headless Chromium (`fetch`, XHR, parent DOM, `localStorage`, IndexedDB, `eval`, `new Function`, `Worker`, `Image`, nested `iframe`, `window.open` are all blocked). The only door is `postMessage` to the portal, which validates every call.

### Extensions never draw into the app
They return a **declarative tree** (`text`, `heading`, `button`, `input`, `progress`, `list`, `row`, `column`); BlackMusic renders it with its own components, so an extension can't inject HTML/CSS/script, and every theme, identity and skin applies automatically.

## Package format (`.raven` / `.zip`)

A ZIP with `manifest.json` at its root, the script named by `main`, and an optional `icon.svg`. Build one with the generator:

```
npx ravensyntha create "My Extension"     # or: npx ravensyntha ui   (a form in your browser)
cd my-extension
npx ravensyntha validate
npx ravensyntha pack                       # → raven.my-extension-1.0.0.raven  (+ SHA-256; builds are reproducible)
```

`.ravensynthaignore` excludes files from the package (`node_modules`, `.git` and `*.raven` are always excluded). Typings for the `create` API ship in `types/create.d.ts`.

### Manifest

| Field | Notes |
|---|---|
| `manifestVersion` | `1` |
| `id` | lowercase, dashes, optional dots (`raven.music-recognition`) |
| `name`, `description`, `author`, `version` (semver) | `longDescription`, `github` (https://github.com/…), `license` optional |
| `icon` | relative `.svg` inside the package — validated (no script, handlers, foreign or external content) and shown only through `<img>` |
| `stack` | technologies used |
| `entryModes` | `ui`, `cli` |
| `targets` | Where the extension is relevant: `navigation:search`, `navigation:services`, `home`, `playground`, `local`, `online`, `library`, `folder`, `all`. **An extension's own interface (the `container` UI) is only ever shown in the Playground — as an icon that opens a popup; no other page draws it.** `targets` therefore only steers the navigation / footer slots and documents where its hook-based functions apply. **`settings` is not allowed** — Settings only manages extensions |
| `capabilities` | the hook groups used (see the hook reference) |
| `permissions.exec` | bare program names (e.g. `mytool`) — no paths, no shell syntax; desktop only |
| `permissions.network` | host names; HTTPS only |
| `platforms` | `desktop`, `mobile` (`process.exec` ⇒ desktop only) |
| `main` | the script run in the sandbox |
| `cli.commands` | documented commands shown in `help`, Commands and Extensions |
| `configuration` | user-editable fields (strings may be `secret`) |
| `engines.blackmusic` | `">=3.1.0"` |

## Install flow
Pick a package → BlackMusic validates it (nothing is stored or run yet) → a review dialog lists, in plain language, what it can do and where it works → programs and hosts it asks for are **separate, unticked tick-boxes** (interpreters such as PowerShell/Python/cmd carry a "can run ANY code" warning) → Install. Updating keeps settings and grants, but new permissions need approval again. A manifest-only JSON import is for development; it has no code and can't run.

## Management (Settings → Extensions)
Enable/disable each extension, configure it and its permission grants, **Kill** a running one, update (re-upload a newer package), remove. Global: **Disable all extensions** (every extension off, the system stays available) and **Extension system** off (nothing runs, all extension UI is hidden, **installed packages and settings are kept**). Official extensions bundled with the app are listed there to install.

## Safety summary
Everything runs in the sandbox; every call is permission-checked; exec uses an argument list (no shell) and `{{track:ID}}` is the only way a file path reaches a program; network is HTTPS to approved hosts only (redirects to other hosts aren't followed); metadata can only be **proposed** — BlackMusic's own editor opens pre-filled and nothing is written until the user saves; rate limit 400 hook calls/s, UI ≤ 400 nodes, storage 256 KB, exec output ≤ 1 MB.

## Known limits (be honest with users)
- A sandboxed script can still spin the CPU (an infinite loop); **Kill** removes it. True OS-process isolation would need a separate process per extension.
- Updates are by re-importing a package; there is no online extension feed yet ("Update all" explains this).
- Mobile can run UI/CLI extensions that need no programs; `process.exec` is desktop only, and extension network access is desktop only for now.
- The terminal behind the Playground uses plain pipes, not a PTY (see the terminal notes in `IMPLEMENTATION_3_1_0.md`).
- The Rust side (`extensions.rs`, `terminal.rs`) was written without a compiler available and **must be built and tested** before release.

## Official extension: Music Recognition
`extensions/music-recognition/` — identifies a track from its audio and offers the result to copy or to review in BlackMusic's tag editor (your files are never changed automatically). It can be pointed at the Playground film strip, at library tracks with missing or meaningless tags, or at whatever is playing, and it is also available from the terminal (`recognize`).

Setup is a one-time step guided from **Settings → Extensions → Music Recognition** (the technical requirements and the permission it asks for are listed there and in the install dialog). Recognition is best-effort: it can fail on very recent releases, noisy or edited audio, short clips and recordings that aren't in the public catalogues it consults, and it never claims universal recognition.


## Where an extension's parts appear
| Kind (`entryModes`) | Interface | Functions |
|---|---|---|
| `ui` | Playground → Extensions row: an **icon**; click opens its **popup window** | via hooks, from anywhere the permissions allow |
| `cli` | Terminal → Extensions tab, with its commands | commands run in the terminal |
| `ui` + `cli` (hybrid) | both of the above | via hooks |

**Popup windows (§8.13)** are BlackMusic's one reusable window (`app/overlay/FloatingWindow`): drag by the title bar, resize from the corner, minimize, close (Esc closes only the front window). Stacking comes from one central stack (`lib/windowStack.ts`, via `useWindowStacking`) — the window you click comes to the front, the others stay open behind it with their state; clicking an extension's icon again brings its window forward (and restores it if minimized). Position, size and minimized state are remembered per extension.
