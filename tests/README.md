# Tests

`pnpm test:3.1` runs every `*.test.mjs` / `*.test.cjs` here against the REAL source modules (transpiled on the fly) in plain Node — no browser, no network.

| File | Covers |
|---|---|
| `playback-recovery` | failure classification, bounded retry → restart → skip, truncated-end handling, notification de-dupe |
| `online-playlists` | the online playlist model, source-aware playback rule, link-import mapping, defensive loading |
| `offline-session` | persisted offline login marker (no secrets), start-up decisions, revoked vs offline errors |
| `appearance` | all 378 mode × identity × skin combinations, independence, None, normalisation |
| `source-resolution` | per-service capability table, the planner, mobile never gets stream extraction, user-facing wording |
| `terminal-cli` | CLI parsing, commands, help/docs, extension command docs, typo suggestions |
| `ravensyntha-package` | `.raven` build/read round-trip, reproducible builds, manifest rules, hostile ZIPs, SVG validation |
| `hook-portal` | 27 hooks: capability/permission checks, injection resistance, limits, plain-data results |
| `music-recognition` | the official extension's pipeline against a mocked `create` API |

**Not covered here (needs a browser / toolchain):** the sandbox isolation and the extension lifecycle were verified in headless Chromium during development; the Rust (`terminal.rs`, `extensions.rs`) and the Android/iOS builds can only be verified with the real toolchains — run `cargo check` and your normal builds before releasing.
