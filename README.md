# CCLI Downloader

A desktop app for worship team musicians that downloads a whole setlist of
chord charts from [CCLI SongSelect](https://songselect.ccli.com) in one go.

![CCLI Downloader: a setlist on the left, the selected song's keys and lyrics on the right](docs/screenshots/01-main.png)

You list the songs for a service, by name or CCLI number, and pick the key or
keys each one should be in. The app then saves every chord chart PDF into a
dated folder, numbered in setlist order:

```
2026-12-13 - Morning service/
  01 - Way Maker (E).pdf
  02.1 - Goodness of God (Ab).pdf
  02.2 - Goodness of God (Bb).pdf
  03 - No One (D).pdf
```

Each person uses **their own SongSelect login and subscription**. Your plan
must include chord sheets. The app never sees or stores your password.

Built with Tauri 2 (Rust) and React 19 + TypeScript.

## How it works

- **You sign in on SongSelect's own pages** inside a window in the app. The
  login is kept between launches, the same way a browser keeps it.
- **SongSelect has no public API**, so the app makes the same requests the
  SongSelect website makes. They run inside that signed-in window, so
  SongSelect sees your normal browser session. The Rust side tells the window
  what to fetch, then checks the replies and writes the files.
- **It behaves like a person clicking through the site.** It sends one request
  at a time, waits a random 2–5 seconds between requests, and stops if
  SongSelect refuses a request or asks you to sign in again, rather than
  retrying. Files that already exist are skipped, so running the setlist again
  only fetches what's missing.

More detail is in [`docs/`](docs/):

- [`01-app-investigation.md`](docs/01-app-investigation.md): goals and the
  account-safety rules.
- [`02-songselect-endpoints.md`](docs/02-songselect-endpoints.md): the
  SongSelect requests the app uses.
- [`03-implementation-plan.md`](docs/03-implementation-plan.md): the plan and
  progress log.

## Installing

Download the installer for your computer from the
[latest release](https://github.com/carl-eis/ccli-pdf-creator/releases/latest):

| Computer                     | File                                      |
| ---------------------------- | ----------------------------------------- |
| Windows 10 or 11             | `CCLI.Downloader_<version>_x64-setup.exe` |
| Mac (Apple Silicon or Intel) | `CCLI.Downloader_<version>_universal.dmg` |

The installers are **not code-signed** yet, so Windows and macOS warn you the
first time. That's expected. Here's how to get past it.

### Windows

1. Run the `-setup.exe`. If **"Windows protected your PC"** appears, click
   **More info**, then **Run anyway**.
2. The installer installs just for you and doesn't need an administrator.
   Start **CCLI Downloader** from the Start menu.

(The `.msi` installs the same app, for anyone who prefers MSI.)

### macOS

1. Open the `.dmg` and drag **CCLI Downloader** into **Applications**.
2. Open it from Applications. The first time, macOS says it can't check the
   app for malicious software. Click **Done** (or **OK**), not **Move to Bin**.
3. Open **System Settings → Privacy & Security**, scroll down to the message
   about CCLI Downloader, click **Open Anyway** and confirm with your
   password. On macOS 14 or older you can instead right-click the app in
   Applications, choose **Open**, then **Open** again.

If macOS still won't open it, run this once in Terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/CCLI Downloader.app"
```

### Updating

There's no auto-update yet. Install the newer version over the old one; your
sign-in, output folder and chart settings are kept. The version you have is
shown at the bottom of **Output & chart defaults**.

## Using it

1. Click **Open SongSelect sign-in**. A SongSelect window opens. Sign in
   there and pick your organisation if asked. The window hides itself once
   you're signed in, and you stay signed in next time you open the app.
2. Add songs with the box under the setlist. A CCLI number is looked up
   straight away; a name opens a list of matches to pick the right song from.
   Drag the grip on a row to reorder.
3. Select a song to choose one or more keys. The original key is pre-selected
   and underlined. Under **Chart for this song** you can give it its own
   columns and text size.
4. Open **Output & chart defaults** to set the chart style, columns, font and
   size, the output folder, the service date (defaults to next Sunday) and an
   optional setlist name. It lists the exact file names that will be written.
5. Click **Download all** in the bar at the bottom. Charts download one at a
   time, a few seconds apart, so a 6-song setlist takes about a minute.
6. When it's done, **Open folder** shows the files. If anything failed,
   **Retry failed** fetches just those; files already there are skipped.

If SongSelect signs you out or pushes back mid-run, the download pauses and
tells you what to do (sign in again, or wait a few minutes) and then
**Continue**. It never retries on its own. The moon/sun button switches
between light and dark.

## Status

The app is feature-complete for v1 and tested on Windows. macOS builds are
produced by CI but haven't been tried by hand yet. See the
[implementation plan](docs/03-implementation-plan.md) for what's left.

## Running it locally

### Prerequisites

- **Node.js 24+** (npm comes with it).
- **Rust stable, 1.88 or newer**, installed with [rustup](https://rustup.rs).
- **The Tauri system dependencies for your OS.** See the
  [Tauri prerequisites guide](https://tauri.app/start/prerequisites/). In
  short:
  - **Windows:** Microsoft C++ Build Tools ("Desktop development with C++")
    and the WebView2 runtime. WebView2 is already installed on Windows 10 and 11.
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`).

### Start the app

```sh
npm install
npm run tauri dev
```

The first run compiles the Rust side, which takes a few minutes. Later runs
are much faster. The frontend hot-reloads while the app is open. Rust changes
trigger a rebuild and restart.

Then follow [Using it](#using-it) above.

### Dev-only: download a sample setlist

This exercises the full download path against your real account. It fetches
a hard-coded 3-song setlist (4 PDFs) into
`<Downloads>/ccli-dev/<next Sunday> - Dev sample/`.

```sh
# bash / zsh
CCLI_DEV_SAMPLE=1 npm run tauri dev
```

```powershell
# PowerShell
$env:CCLI_DEV_SAMPLE = "1"; npm run tauri dev
```

Sign in first (in an earlier run) so the session is already there. Progress
is printed to the terminal. Dev builds also log one line per SongSelect
request (method, path, status and timing). They never log cookies, tokens,
query strings or response bodies.

## Development

| Task                      | Command                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| Run the app               | `npm run tauri dev`                                                      |
| Frontend tests (Vitest)   | `npm test`                                                               |
| Lint / format / typecheck | `npm run lint`, `npm run format`, `npm run typecheck`                    |
| Rust tests                | `cd src-tauri && cargo test`                                             |
| Regenerate app icons      | `npm run icons` (from `app-icon.svg`)                                    |
| Build installers locally  | `npm run tauri build`                                                    |
| Rust format / lint        | `cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings` |

CI (`.github/workflows/ci.yml`) runs all of the above on Windows and macOS.
Run `npm run build` once before `cargo clippy` or `cargo test` on a fresh
clone, because the Rust build expects the `dist/` folder to exist.

### Releasing

The version lives in `package.json` only. `tauri.conf.json` reads it from
there, and `npm version` copies it into `Cargo.toml` and `Cargo.lock`
(`scripts/sync-version.mjs`; CI fails if they ever disagree).

In Claude Code, `/release [patch|minor|major]` does all of this, including the
release notes (`.claude/commands/release.md`). By hand:

1. On `master`, with CI green: `npm version 0.2.0` (or `patch` / `minor`).
   This bumps every version, commits, and tags `v0.2.0`.
2. `git push --follow-tags`.
3. The **Release** workflow (`.github/workflows/release.yml`) builds the
   Windows `.exe` + `.msi` and the universal macOS `.dmg`, and attaches them
   to a **draft** GitHub Release. Check it, edit the notes, then **Publish**.

To try the build pipeline without releasing, run the Release workflow by hand
from the Actions tab; the installers appear as workflow artifacts.

### Project layout

```
app-icon.svg              source for every app icon size
scripts/sync-version.mjs  keeps Cargo versions in step with package.json
src/                      React UI
  App.tsx                 page layout and resolve flow
  api.ts                  typed wrappers over the Rust commands
  setlist.ts              setlist row state and helpers
  settings.ts             saved settings (last folder, chart options)
  useSession.ts           SongSelect login state
  components/             session bar, setlist editor, pickers, output panel
src-tauri/src/
  bridge/                 runs fetch() inside the SongSelect window and
                          returns the replies to Rust
  session.rs              the SongSelect window, log in / log out
  api/                    typed SongSelect calls, error mapping, chart options
  throttle.rs             one request at a time, with jittered gaps and backoff
  naming.rs               file and folder names
  batch.rs                setlist → plan → downloads, with progress events
  commands.rs             commands the UI calls
```

### Security notes

- The SongSelect website (a remote origin) can call **only one** app command,
  `bridge_reply`. See `src-tauri/capabilities/songselect-bridge.json`. Every
  reply is treated as untrusted: it has to match a random request ID, stay
  under a size limit, and a PDF has to start with the PDF file signature.
- Raw network captures can contain live session tokens. Save them as
  `*.raw.txt` or `*.har`, which git ignores, and redact them before committing.
