# CCLI Downloader

Download a whole setlist of chord charts from
[CCLI SongSelect](https://songselect.ccli.com) in one go.

![CCLI Downloader: a setlist on the left, the selected song's keys and lyrics on the right](docs/screenshots/01-main.png)

List the songs for a service, by name or CCLI number, and pick the key (or
keys) for each one. Click **Download all** and every chord chart PDF lands in
a dated folder, numbered in setlist order:

You sign in with **your own SongSelect account**, and your subscription must
include chord sheets. You sign in on SongSelect's own page, so the app never
sees your password.

# Downloads

Get the installer for your computer from the
[latest release](https://github.com/carl-eis/ccli-pdf-creator/releases/latest):

| Computer                     | File                                      |
| ---------------------------- | ----------------------------------------- |
| Windows 10 or 11             | `CCLI.Downloader_<version>_x64-setup.exe` |
| Mac (Apple Silicon or Intel) | `CCLI.Downloader_<version>_universal.dmg` |

> The installers aren't code-signed yet, so Windows and macOS warn you the
> first time. This can be safely ignored.

## Windows

Run the `-setup.exe`. If **"Windows protected your PC"** appears,
click **More info**, then **Run anyway**. It installs just for you (no
administrator needed); start **CCLI Downloader** from the Start menu.

## Mac

Open the `.dmg` and drag **CCLI Downloader** into **Applications**,
then open it. When macOS says it can't check the app, click **Done**. Go to
**System Settings → Privacy & Security**, scroll down, click **Open Anyway**
next to CCLI Downloader, and confirm. (On macOS 14 or older: right-click the
app, choose **Open**, then **Open** again.) If it still won't open, run this
once in Terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/CCLI Downloader.app"
```

**Updating:** install the new version over the old one. Your sign-in, folder,
chart settings and saved set lists are kept. Your version is shown at the bottom of
**Output & chart defaults**.

## Using it

1. Click **Open SongSelect sign-in** and sign in in the window that opens
   (pick your organisation if asked). You stay signed in next time.
2. Add songs in the box under the setlist: a CCLI number is looked up straight
   away, a name shows matches to pick from. Drag a row's grip to reorder.
3. Select a song to choose its keys. The original key is pre-selected and
   underlined. **Nashville Chart**, under the keys, adds a number chart
   (saved as `… (Numbers).pdf`). Tick **Show chords** above the lyrics to
   see the chords in the original key, which helps tell apart versions with
   the same words. **Chart for this song** gives it its own columns or text
   size.
   **Spotify** and **YouTube**, next to the title, search for the song (title
   and first writer) in your browser.
4. In **Output & chart defaults**, choose the folder, service date (next
   Sunday by default), an optional setlist name and the chord style. File
   names include the song's CCLI number before the key, e.g.
   `02.1 - Song Title - [1234567] (E).pdf`; untick the option to leave it
   out. It lists the exact files that will be written.
5. Click **Download all**. Charts download one at a time, a few seconds apart,
   so a 6-song setlist takes about a minute. Then **Open folder**.

**Saving set lists:** **Save list**, above the setlist, keeps the current set
list (its songs, keys, chart settings, name and date). **Saved Lists** shows
every saved list to open again or delete. Song details (title, authors,
original key) are remembered on this computer, so opening a saved list asks
SongSelect for nothing; those songs show a **Cached** badge with
**Refresh from SongSelect**. Lyrics are never stored, so refresh to see them.
**Logs** lists what the app has done, including every request to SongSelect.

If something fails, **Retry failed** fetches just those (files already there
are skipped). If SongSelect signs you out or pushes back mid-run, the download
pauses and tells you what to do, then **Continue**. It never retries on its
own.

---

# Development

The app is built with Tauri 2 (Rust) and React 19 + TypeScript. It's
feature-complete for v1 and tested on Windows; macOS hasn't been tried by
hand yet. See the [implementation plan](docs/03-implementation-plan.md) for
what's left.

### How it works

- **SongSelect has no public API**, so the app makes the same requests the
  SongSelect website makes. They run as `fetch()` inside a hidden window that
  is signed in to SongSelect, so SongSelect sees a normal browser session. The
  Rust side tells that window what to fetch, checks the replies and writes the
  files.
- **It behaves like a person clicking through the site:** one request at a
  time, a random 2–5 seconds apart while you look songs up and 3–7 seconds
  apart while downloading, and it stops (rather than retrying) if
  SongSelect refuses a request or asks you to sign in again.

More detail is in [`docs/`](docs/):
[`01-app-investigation.md`](docs/01-app-investigation.md) (goals and the
account-safety rules),
[`02-songselect-endpoints.md`](docs/02-songselect-endpoints.md) (the
SongSelect requests) and
[`03-implementation-plan.md`](docs/03-implementation-plan.md) (plan and
progress log).

### Prerequisites

- **Node.js 24+** (npm comes with it).
- **Rust stable, 1.88 or newer**, installed with [rustup](https://rustup.rs).
- **The Tauri system dependencies for your OS**
  ([guide](https://tauri.app/start/prerequisites/)):
  - **Windows:** Microsoft C++ Build Tools ("Desktop development with C++")
    and WebView2 (already on Windows 10 and 11).
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`).

### Run the app

```sh
npm install
npm run tauri dev
```

The first run compiles the Rust side, which takes a few minutes; later runs
are much faster. The frontend hot-reloads, and Rust changes trigger a rebuild
and restart.

### Commands

| Task                      | Command                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| Run the app               | `npm run tauri dev`                                                      |
| Frontend tests (Vitest)   | `npm test`                                                               |
| Lint / format / typecheck | `npm run lint`, `npm run format`, `npm run typecheck`                    |
| Rust tests                | `cd src-tauri && cargo test`                                             |
| Rust format / lint        | `cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings` |
| Build installers locally  | `npm run tauri build` (output in `src-tauri/target/release/bundle/`)     |
| Regenerate app icons      | `npm run icons` (from `app-icon.svg`)                                    |

CI (`.github/workflows/ci.yml`) runs the checks and tests on Windows and
macOS for every push to `master` and every pull request. On a fresh clone, run
`npm run build` once before `cargo clippy` or `cargo test`: the Rust build
expects the `dist/` folder to exist.

### Dev-only: download a sample setlist

Exercises the full download path against your real account: a hard-coded
3-song setlist (4 PDFs) goes into
`<Downloads>/ccli-dev/<next Sunday> - Dev sample/`. Sign in in an earlier run
first.

```sh
CCLI_DEV_SAMPLE=1 npm run tauri dev                  # bash / zsh
$env:CCLI_DEV_SAMPLE = "1"; npm run tauri dev        # PowerShell
```

Progress is printed to the terminal. Dev builds log one line per SongSelect
request (method, path, status, timing), never cookies, tokens, query strings
or response bodies.

### Project layout

```
app-icon.svg              source for every app icon size
scripts/sync-version.mjs  keeps Cargo versions in step with package.json
src/                      React UI
  App.tsx                 page layout and resolve flow
  api.ts                  typed wrappers over the Rust commands
  setlist.ts              setlist row state and helpers
  settings.ts             saved settings (last folder, chart options)
  labels.ts               display text shared by several panes
  useSession.ts           SongSelect login state
  components/             top bar and tabs, setlist editor, pickers, output
                          panel, saved lists, logs
src-tauri/src/
  bridge/                 runs fetch() inside the SongSelect window and
                          returns the replies to Rust
  session.rs              the SongSelect window, log in / log out
  api/                    typed SongSelect calls, error mapping, chart options
  throttle.rs             one request at a time, with jittered gaps and backoff
  naming.rs               file and folder names
  batch.rs                setlist → plan → downloads, with progress events
  db.rs                   SQLite: song facts cache, settings, saved set
                          lists, activity log
  commands.rs             commands the UI calls
```

### Security notes

- The SongSelect website (a remote origin) can call **only one** app command,
  `bridge_reply` (`src-tauri/capabilities/songselect-bridge.json`). Every
  reply is treated as untrusted: it must match a random request ID, stay under
  a size limit, and a PDF must start with the PDF file signature.
- Raw network captures can contain live session tokens. Save them as
  `*.raw.txt` or `*.har`, which git ignores, and redact them before committing.

---

# Releasing

Releases are built by the **Release** workflow
(`.github/workflows/release.yml`) on GitHub's Windows and macOS runners. It
publishes a GitHub Release for the tag straight away, and adds the Windows
`.exe` + `.msi` and the universal macOS `.dmg` to it as each build finishes
(10–15 minutes). The builds are unsigned.

**The version lives in `package.json` only.** `tauri.conf.json` reads it from
there, and `npm version` copies it into `Cargo.toml` and `Cargo.lock`
(`scripts/sync-version.mjs`). CI and the release workflow fail if they ever
disagree, or if a release tag doesn't match.

### From your machine

With Claude Code, on an up-to-date `master`:

```
/release            # or /release patch | minor | major
```

It reviews the changes since the last tag, picks and applies the version bump,
runs the checks, commits `chore: release vX.Y.Z`, tags, pushes, waits for the
workflow and writes the release notes
(`.claude/commands/release.md`).

By hand:

1. On `master`, with CI green: `npm version patch` (or `minor`, or an exact
   `0.2.0`). This bumps every version file, commits and tags `v0.2.0`.
2. `git push --follow-tags`. The tag starts the Release workflow, which
   publishes the release.
3. Optionally, edit the release notes under **Releases**.

### From GitHub

1. Bump the version in a pull request (`npm version patch --no-git-tag-version`,
   commit, open the PR) and merge it into `master`.
2. Go to **Actions → Release → Run workflow**, choose `master`, tick **Create
   a release**, and run it. It tags `master` as `v<version>` (and
   refuses if that tag already exists), publishes the release, then builds.
3. Optionally, edit the release notes under **Releases**.

To try a build without releasing anything, run the workflow from any branch
with the box unticked: the installers appear as artifacts on the run's page.
