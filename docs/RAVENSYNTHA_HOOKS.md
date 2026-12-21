# RavenSyntha hook reference

> **Generated** from `src/lib/ravensyntha/hooks.ts` by `pnpm ravensyntha:sync`. Every hook below exists in the code today; nothing here is aspirational.
> API version 3.1.0 · manifest version 1

An extension runs in a sandboxed frame with **no** access to BlackMusic's state, DOM, storage, network or Tauri. The only door is the `create` object. Each call is checked against the capabilities in your `manifest.json`; programs and hosts additionally need the user's approval at install time. A denied call rejects with `error.code === "denied"`.

## Hooks

| Call | Needs capability | What it does |
|---|---|---|
| `create.playback.getState()` | `playback.read` | Current playback state and track. |
| `create.playback.getQueue()` | `playback.read` | The up-next queue (up to 200 tracks). |
| `create.playback.play()` | `playback.control` | Resume playback. |
| `create.playback.pause()` | `playback.control` | Pause playback. |
| `create.playback.toggle()` | `playback.control` | Play or pause. |
| `create.playback.next()` | `playback.control` | Next track. |
| `create.playback.previous()` | `playback.control` | Previous track. |
| `create.playback.seek()` | `playback.control` | Seek to a position in seconds. |
| `create.playback.setVolume()` | `playback.control` | Volume from 0 to 1. |
| `create.playback.playTrack()` | `playback.control` | Play a track that is in the library or queue, by id. |
| `create.library.getTracks()` | `library.read` | Search/list library tracks (metadata only, no paths). |
| `create.library.getPlaylists()` | `library.read` | Library playlists (names and track ids). |
| `create.metadata.get()` | `metadata.read` | Tag fields of one track. |
| `create.metadata.propose()` | `metadata.write` | Offer corrected tags. Opens BlackMusic's own metadata editor pre-filled; nothing is written until the user confirms. |
| `create.filmstrip.getTracks()` | `filmstrip.read` | Tracks shown in the Playground film strip. |
| `create.stage.getState()` | `stage.read` | Playground stage: audio or video. |
| `create.lyrics.getState()` | `lyrics.read` | Whether lyrics exist, how many lines, the current line. |
| `create.lyrics.getLines()` | `lyrics.read` | The lyric lines of the current track (up to 300), if BlackMusic has them. |
| `create.ui.setNavigation()` | `ui.navigation` | Declarative UI for the navigation area. |
| `create.ui.setContainer()` | `ui.container` | Declarative UI for the main container. |
| `create.ui.setFooter()` | `ui.footer` | Declarative UI for the footer. |
| `create.notify()` | `ui.container` | Show a BlackMusic notification (title + short text). |
| `create.storage.get()` | `storage` | Read a value from this extension's private storage. |
| `create.storage.set()` | `storage` | Write a value (256 KB total per extension). |
| `create.storage.remove()` | `storage` | Delete a stored value. |
| `create.process.exec()` | `process.exec` | Run an approved program with an argument list (no shell). Desktop only. |
| `create.network.fetch()` | `network.http` | HTTPS request to a host the extension declared and you approved. |

Also available without a capability: `create.manifest`, `create.ui.onAction`, `create.cli.onCommand`, `create.lifecycle.onActivate/onDeactivate`, `create.events.on` (subject to the event table below).

## Events (`create.events.on`)

| Event | Needs capability |
|---|---|
| `playback:state` | `events.app` |
| `playback:track` | `events.app` |
| `library:changed` | `events.app` |
| `app:ready` | `events.app` |
| `navigation:route` | `events.navigation` |

## Capabilities

- `playback.read`
- `playback.control`
- `library.read`
- `metadata.read`
- `metadata.write`
- `filmstrip.read`
- `stage.read`
- `lyrics.read`
- `ui.navigation`
- `ui.container`
- `ui.footer`
- `events.app`
- `events.navigation`
- `process.exec`
- `network.http`
- `storage`

## Targets (where an extension may appear)

- `navigation:search`
- `navigation:services`
- `home`
- `playground`
- `local`
- `online`
- `library`
- `folder`
- `all`

**Settings is not a target.** It is where extensions are managed; no extension can add anything to it.

## Permissions

- `permissions.exec`: bare program names (e.g. `mytool`). No paths, no shell syntax. Arguments are passed as a list — never through a shell. Desktop only. The user must tick each program at install.
- `permissions.network`: host names. HTTPS only; redirects to other hosts are not followed. The user must tick each host.
- In `process.exec` arguments, `{{track:<id>}}` becomes that library track's file path — an extension never learns or chooses an arbitrary path.

## Limits

- UI trees: ≤ 400 nodes, depth ≤ 8, vocabulary: text, heading, button, input, progress, list, row, column
- Private storage: 256 KB per extension
- exec: ≤ 64 arguments, ≤ 4096 chars each, timeout ≤ 10 min, output ≤ 1 MB
- fetch: request body ≤ 256 KB, response ≤ 1 MB
- queue / film strip results ≤ 200 tracks; library search ≤ 500
- ≤ 400 hook calls per second before the extension is stopped
