# RavenSyntha ↔ BlackMusic compatibility record (§19.1)

| BlackMusic | RavenSyntha generator/SDK (`packages/ravensyntha`) | Extension API version (`RAVENSYNTHA_API_VERSION`) | Manifest version | Accepted `engines.blackmusic` |
|---|---|---|---|---|
| 3.1.0 | 1.0.0 | 1 | 1 | `>=3.1.0` (and any lower bound ≤ 3.1.0) |

- Extensions may declare `api: { min, max }` (integers). The host refuses an extension whose range excludes the API version it provides, and says why.
- A contract change (new required field, changed hook semantics) must bump `RAVENSYNTHA_API_VERSION`, add a row here, and keep the compatibility tests (`tests/ravensyntha-package.test.mjs`, `tests/hook-portal.test.mjs`) passing for the previous version's fixtures.
- **Repository boundary (honest status):** the generator/SDK is a separately versioned workspace package inside this repository (`packages/ravensyntha`), with its own `package.json`, CLI and generated validator copy (`pnpm ravensyntha:sync` / `:check`). It has **not** been split into a separate Git repository — that is a repository-hosting step the project owner has to do (copy `packages/ravensyntha`, its tests and docs). Until then, BlackMusic releases carry exactly this folder, so the production package already contains the matching runtime; no separate end-user install exists.
- Development-only material (tests, caches, `.git`, secrets) is kept out of the production copy by `scripts/prepare-production-build.mjs`.
