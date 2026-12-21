# Changelog

## 3.1.0 — recovery, appearance, extensions

- Playback: automatic recovery from decode/stream failures (retry → restart → next playable track), a real animated timeline control, active-play indicators everywhere, fixed `.aac` handling.
- Appearance Engine: UI mode + Color Identity + Visual Skin, each independent with an explicit None; live preview.
- Original SVG icon set; fallback artwork (still/animated) for tracks without covers; unified design-system rules.
- Context menus (right-click / long-press) for Local, Home, Library and Online; Online playlists stored on-device; Sidebar Playlists and Favorites; Favorites keep their source.
- Mobile Dock Mode and a 3-second inactivity fade (also on the desktop dock); Global Playback is hidden on the Playground.
- Persisted offline sign-in (non-secret marker, re-verified when back online).
- Desktop: Playground terminal; RavenSyntha extension system (sandboxed, permission-checked) with a generator CLI, Settings management and the Music Recognition extension.
- Build: desktop release workflow no longer depends on optional signing secrets; Android linker/Kotlin/Rust warning fixes; NDK aligned to 27.0.12077973.
- Wording: user-facing text describes what BlackMusic is doing, not the internal tools behind it (Settings keeps technical configuration).

See `docs/RAVENSYNTHA.md` for the extension system.

## 3.0.0 — stability and cross-platform update
Full status and what you must supply: `REQUIREMENTS_3_0_0.md`.

**Fixed:** Cover Battle reliability · audio focus (Android, iOS) · instant media notification · mobile OAuth return · iOS CI · Windows/macOS code signing in CI · import speed · SD-card discovery (with diagnostics).
**Improved:** standard playback and notification icons · Playground controls, smart queue strip, full-queue window · Folder sizes + other-device folders · Home badges, Memory Highlights, Listening Diary · Library on mobile · Settings redesigned into blocks, automatic update check with progress · no blank screens (error screens + global error watcher) · yt-dlp / desktop FFmpeg / whisper executable compiled out of mobile builds.
**New:** Equalizer · lyrics upload · fullscreen controls · progress-bar animations · Local A–Z tabs and mini search · Online Map/Milestones/Graph, Discover · Library tabs + genre cards · Music by country · safe tag editing with rollback + AI thumbnail · optional Music Portable Sync with device-to-device copy or buffered streaming · backup, restore and export · Meet Room and Session Share (online and same-Wi-Fi) · Android widget · Android TV and webOS · optional on-device FFmpeg and speech-to-text on mobile.

## 2.2.0 — immediate fix (not yet released)
**Desktop**
- Whisper: `whisper-cli failed: unknown error` was the Windows loader failing (the bundled `whisper-cli.exe` is the *shared* build and its DLLs were never shipped). DLLs are now bundled (`tauri.windows.conf.json`), put on the child's PATH, pre-checked, and every failure maps to a readable message. One run at a time, cancellable, 45-min timeout, per-run scratch folder, empty transcripts are never saved.
- Tidal 401: a stale pasted token always beat the client-credentials exchange. Order is now backend broker → unexpired pasted token → dev-only client credentials; a 401 retries once with a fresh token; 401/403/429/5xx/network are told apart. The confidential secret no longer ships in production bundles (`GET /api/tidal/token` on the promotions server). Tracks now use their own artist.

**Mobile / UI**
- Zoom lock (viewport + gesture guards), hidden scrollbars, safe areas, no horizontal overflow (the cause of the shrunken, cut-off canvas).
- Top bar fits: Services · Undo/Redo · Search icon · Theme · Notifications · Account. Services is a left drawer; search opens a top-layer overlay.
- Seven swipeable bottom tabs (Local restored), above the system navigation bar (Android inset handling in `android-post-init`).
- Compact playback bar with a speaker button → volume popover. Library tabs under the title, no background.
- Playground fullscreen works on every platform (OS window / Fullscreen API / immersive stage).
- Audio filters apply and revert immediately (last filter off now clears the chain; no silent routing into a suspended context; analyser leak fixed).
- Banner upload no longer needs `fs:allow-copy-file`.
- Media Controls / Media Notification (lock screen & notification shade) via Media Session + Android native service.

**Library scanning**
- Symlinks followed, unreadable folders reported, inaccessible ≠ empty (existing tracks are kept), SD cards/volumes discovered, rescan on return to the app, queued (never concurrent) scans, whole-segment path matching, wider audio extensions, skipped-file diagnostics, Android folder-picker URIs converted to paths.
See `REQUIREMENTS_2_2_0.md` for the item-by-item status and `src/lib/changelog.ts` for the in-app notes.

## 2.1.0

See `src/lib/changelog.ts` for the in-app "What's new" list (shown from the 2.1.0 notification).

### Needs your setup (code is done, credentials/binaries are not)
- Supabase: enable the Spotify provider; add `blackmusic://auth/callback` to Redirect URLs.
- `yt-dlp` installed and on PATH (Video Mode + Download).
- `pnpm add -D exiftool-vendored && pnpm prepare:exiftool` also universalforce install | pnpm add -D exiftool-vendored exiftool-vendored.exe exiftool-vendored.pl (metadata editing).
- Service keys in `.env` or Settings → Service API keys.
- Promotions: deploy `server/promotions-server.mjs` with `INVOLVE_API_KEY` / `INVOLVE_API_SECRET`, set `VITE_PROMOTIONS_API_URL`; paste your tracking link into `src/lib/promotions/manualPromotions.ts`.
- `pnpm install` (adds `@tauri-apps/plugin-http`) then `pnpm tauri:dev`; Cargo adds `tauri-plugin-http`, `tauri-plugin-single-instance`, `lofty`.

### Fast import
Rust command `scan_folder_fast` (src-tauri/src/importer.rs): discover → stat/skip unchanged → parallel header-only tag read → one result → one UI update. Cover art loads lazily, once per album.
