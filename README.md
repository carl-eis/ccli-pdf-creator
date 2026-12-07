# CCLI Downloader

A desktop app for worship team musicians that downloads a whole setlist of
chord charts from [CCLI SongSelect](https://songselect.ccli.com) in one go.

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

## Status

This is a work in progress, tested on Windows so far. The core downloader
(Phase 2) and the setlist UI (Phase 3) are built. The **"Download all"
button and progress view (Phase 4) are not built yet.** Until then, the only
way to download is the dev sample described below. There are no installers
yet either (Phase 5).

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

### First use

1. Click **Open SongSelect sign-in**. A SongSelect window opens. Sign in
   there and pick your organisation if asked. The window hides itself once
   you're signed in.
2. Add songs with the box under the setlist. A CCLI number is looked up
   straight away; a name opens a list of matches to pick the right song from.
   Drag the grip on a row to reorder.
3. Select a song to choose one or more keys. The original key is pre-selected
   and underlined. Under **Chart for this song** you can give it its own
   columns and text size.
4. Open **Output & chart defaults** to set the chart style, columns, font and
   size, the output folder, the service date (defaults to next Sunday) and an
   optional setlist name. It lists the exact file names that will be written.
5. Click **Download all** in the bar at the bottom. The moon/sun button next
   to **Log out** switches between light and dark.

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
| Rust format / lint        | `cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings` |

CI (`.github/workflows/ci.yml`) runs all of the above on Windows and macOS.
Run `npm run build` once before `cargo clippy` or `cargo test` on a fresh
clone, because the Rust build expects the `dist/` folder to exist.

### Project layout

```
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
