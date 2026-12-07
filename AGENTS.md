# AGENTS.md

## What this is

CCLI Downloader: a desktop app (Windows + macOS) that downloads a whole
setlist of chord-chart PDFs from CCLI SongSelect for a small worship team.
Tauri 2 (Rust) backend, React 19 + TypeScript + Vite frontend.

SongSelect has no public API. Every SongSelect request runs as `fetch()`
inside a hidden Tauri webview that is signed in to `songselect.ccli.com`.
Rust orchestrates, throttles and writes the files; it never sends HTTP to
SongSelect itself.

## Docs

- `README.md`: install, usage, dev setup, commands, project layout, releasing.
- `docs/01-app-investigation.md`: goals and the **account-safety rules**
  (Caveat 3). Read these before touching request behaviour.
- `docs/02-songselect-endpoints.md`: the SongSelect requests and responses.
- `docs/03-implementation-plan.md`: requirements, phases with checkboxes, and
  the progress log. Keep it current when you finish plan items.
- `.claude/commands/release.md`: the release procedure (`/release`).

## Layout

- `src/`: React UI. `api.ts` has typed wrappers over the Rust commands.
- `src-tauri/src/`: `bridge/` (fetch inside the webview), `session.rs`,
  `api/`, `throttle.rs`, `naming.rs`, `batch.rs`, `db.rs` (SQLite: song
  facts cache, settings, saved set lists, activity log), `commands.rs`.
- `scripts/sync-version.mjs`: copies the version into the Cargo files.

## Contributing

- Branch off `master`, open a PR. Don't commit straight to `master`.
- Conventional commits: `feat:`, `fix(scope):`, `docs:`, `chore:`, `ci:` …
- Before pushing, run what CI runs (`.github/workflows/ci.yml`):
  ```sh
  npm run lint && npm run format:check && npm run typecheck && npm test
  cd src-tauri && cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --locked
  ```
  On a fresh clone, run `npm run build` once first: the Rust build needs `dist/`.
- Add or update tests with behaviour changes (Vitest next to the source in
  `src/`, `#[cfg(test)]` modules in Rust).
- Run the app with `npm run tauri dev`. Say which OS you tested on: macOS is
  largely untested by hand.

## Rules

- **Account safety:** one SongSelect request at a time, with human pacing
  (`throttle.rs`). Stop on a challenge, rate limit or expired session; never
  retry automatically. Don't add parallel or faster requests.
- **Security:** the SongSelect origin can call only `bridge_reply`
  (`src-tauri/capabilities/songselect-bridge.json`). Don't widen that, and
  treat every bridge reply as untrusted.
- **Secrets:** never log or commit cookies, tokens, query strings or response
  bodies. Raw captures go in `*.raw.txt` / `*.har` (gitignored) and must be
  redacted before they become fixtures. `secret/` and `docs/prototypes/` are
  gitignored. The activity log (`db.rs`) follows the same rule.
- **Cache:** the database caches only facts about a song (title, slug,
  authors, original key). Never store lyrics, chord charts, PDFs or
  account-dependent data such as `products.*.authorized`.
- **Version:** it lives only in `package.json`. Change it with
  `npm version X.Y.Z --no-git-tag-version` (syncs Cargo), never by hand.
  Releases are cut by tagging `vX.Y.Z`; the release workflow builds and
  publishes them.
