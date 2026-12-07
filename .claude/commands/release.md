---
description: Cut a release - analyse changes since the last tag, bump the version, commit, tag, push to master and publish GitHub release notes
argument-hint: "[patch|minor|major] (optional; overrides the inferred bump)"
allowed-tools: Bash(git:*), Bash(gh:*), Bash(npm:*), Bash(node:*), Bash(cargo:*), Bash(grep:*), Bash(sed:*), Read, Edit, Grep, Glob
---

Cut a new release of CCLI Downloader. Work through the steps in order and stop to ask the user if
anything looks wrong (failing checks, unexpected branch, ambiguous bump, conflicts on push, a
failed release build).

Requested bump override: `$ARGUMENTS` (empty means infer it in step 2).

## 0. Safe to release?

Read `docs/03-implementation-plan.md` (Phase 4 and Phase 5). If the Phase 4 manual QA with a real
setlist is not ticked, or macOS is still recorded as untested, say so and ask the user whether to
release anyway. If they go ahead, the release notes must say clearly what hasn't been tested (for
example, "macOS builds haven't been tried on a Mac yet").

## 1. Analyse the changes since the last release

- `git fetch origin --tags` so the tags and `origin/master` are current.
- Find the last release tag: `git tag --sort=-v:refname | head -1` (tags look like `v0.1.0`). There
  may be none yet.
- Confirm you are on `master` (`git branch --show-current`) and that it is not behind
  `origin/master`. If you are on another branch, stop and ask the user how to proceed.
- Review what changed: `git log <last-tag>..HEAD --oneline --no-merges`, the merged PRs in
  `git log <last-tag>..HEAD --merges --oneline`, `git diff <last-tag>..HEAD --stat`, and the diffs
  of anything whose effect on users isn't clear from the commit message.
- Include uncommitted work too: `git status` and `git diff`. These changes are committed in step 3.
- If there is nothing new since the last tag, stop and tell the user.
- **First release:** if there is no tag yet and `package.json` already has the version you would
  release (it starts at `0.1.0`), release that version as-is: skip the bump in step 2.

## 2. Decide the version and bump it

The version lives in one place: `version` in `package.json`. `src-tauri/tauri.conf.json` reads it
from there (`"version": "../package.json"`), and `scripts/sync-version.mjs` copies it into
`src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`.

Pick the bump (unless `$ARGUMENTS` names one). Before 1.0.0:

- **patch** (default): fixes, docs, CI, refactors, dependency updates.
- **minor**: a user-visible feature, or a change to the saved settings (`settings.json`) that
  older versions can't read.

State the chosen version and a one-line reason before editing. Then:

- `npm version X.Y.Z --no-git-tag-version`. This updates `package.json` and `package-lock.json`,
  and its `version` hook runs `sync-version.mjs` for the Cargo files.
- `npm run version:check` must print that the version is consistent. Check that
  `git diff src-tauri/Cargo.lock` touches only the `ccli-downloader` entry.
- `README.md` and `docs/03-implementation-plan.md`: update anything that names the current version
  or release (the Phase 5 "Release vX" box and the progress log).
- `git grep -n "<old-version>" -- ':!package-lock.json' ':!src-tauri/Cargo.lock'` for anything
  else; leave history alone.

Run the checks CI runs: `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`,
then in `src-tauri/`: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` and
`cargo test --locked` (run `npm run build` first if `dist/` is missing).

## 3. Commit

- Commit uncommitted real work first, in its own commit with a conventional message. Never commit
  secrets, raw captures (`*.raw.txt`, `*.har`), build output or scratch files.
- The bump commit message is exactly `chore: release vX.Y.Z`.

## 4. Tag

- `git tag -a vX.Y.Z -m "vX.Y.Z"` on the release commit. The release workflow
  (`.github/workflows/release.yml`) fails if the tag doesn't match the `package.json` version.

## 5. Push, build and publish the GitHub release

- `git push origin master`, then `git push origin vX.Y.Z`. The tag starts the release workflow,
  which publishes a release named `CCLI Downloader vX.Y.Z` with generic notes straight away,
  then builds the Windows installers (`.exe` + `.msi`) and the universal macOS `.dmg` and
  attaches each to the release as it finishes. Don't create the release yourself with
  `gh release create`: the workflow does it.
- Watch the run: `gh run list --workflow release.yml --limit 1`, then `gh run watch <id>`. If a
  job fails, stop and report the failing step: the release is already public but is missing
  that installer, so ask the user whether to re-run the failed job or take the release down.
- Check the release has all three installers: `gh release view vX.Y.Z --json assets`.
- Write the notes to a temp file, then replace the generic ones:
  `gh release edit vX.Y.Z --title "CCLI Downloader vX.Y.Z" --notes-file <file>`.
- Notes: a one-line summary; `## Features` and/or `## Fixes` with bold-led bullets written for the
  worship team (not developers); `## Download`:
  - **Windows 10/11:** `CCLI.Downloader_X.Y.Z_x64-setup.exe` (or the `.msi`). Unsigned, so
    SmartScreen may warn: **More info > Run anyway**.
  - **Mac (Apple Silicon or Intel):** `CCLI.Downloader_X.Y.Z_universal.dmg`. Unsigned: after the
    first warning, **System Settings > Privacy & Security > Open Anyway**.
  - A link to the install steps: `https://github.com/carl-eis/ccli-pdf-creator#download-and-install`.

  Then any known limits (from step 0), and
  `**Full changelog:** https://github.com/carl-eis/ccli-pdf-creator/compare/<last-tag>...vX.Y.Z`
  (omit for the first release).

- Report back: the version and why, the commits, the release URL, and the workflow run.
