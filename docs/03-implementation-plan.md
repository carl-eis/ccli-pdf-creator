# 03 — Implementation Plan

_Status: drafted 2026-12-07 after the requirements interview. Builds on `01-app-investigation.md` (goals, account-safety rules) and `02-songselect-endpoints.md` (API reference)._

**Progress (2026-12-07):** Phase 0 ✅ done (macOS CI job not yet run, see below). Phase 1 ✅ done **on Windows**; the only open item is the macOS check (bridge IPC + login persistence on WKWebView). Phase 2 ✅ done (exit verified live on Windows). Phase 3 ✅ built (automated tests + live startup check on Windows; the interactive exit walkthrough is still to do by hand). Phase 4 ✅ built (automated tests; the manual QA pass with a real setlist is still to do by hand on Windows and macOS). Phase 5 ✅ built; **v0.2.0 released** (v0.1.1 was the first published release; all before the Phase 4 manual QA. v0.1.2 fixes the macOS login, which was tried on a Mac but the fix isn't verified there yet. v0.2.0 adds saved lists, the song cache, per-song Nashville charts, show chords and listen links). **Next:** Phase 4 manual QA on Windows and macOS, and the clean-machine install check. See the progress log at the end of this document.

---

## 1. Finalised requirements (interview decisions)

| Topic | Decision |
| --- | --- |
| Users | **The user's worship team**: a few musicians, each with their own SongSelect login. |
| Platforms | **Windows + macOS**. Linux is not targeted, though nothing should block it. |
| Stack | Tauri 2, Rust backend, React 19 + TypeScript + Vite frontend (unchanged from `01`). |
| HTTP layer | **In-webview fetch.** All SongSelect requests run as `fetch()` inside a Tauri webview sitting on `songselect.ccli.com`. Rust doesn't send HTTP to SongSelect itself; it orchestrates, throttles and writes files. (Replaces the reqwest + cookie-lift approach in `01` and `02`.) |
| Login | The user signs in on SongSelect's own pages inside that webview. **The session persists** across launches in the webview's own profile, and `GetProfileDetails.signedIn` on launch decides whether to show the login (`user/Ping` can't: it returns 200 when signed out). |
| Song lookup | Each row is a **song name** (resolved via `GetSongSearchResults`, then the user picks the exact match) **or a CCLI number** (no picker needed). |
| Setlist entry | **Form rows only** in v1: add, remove, drag to reorder, and set one or more keys per row. |
| Keys | The picker **mirrors the key strings SongSelect accepts** (recorded in Phase 1). It defaults to `GetSongDetails.defaultKey[0]`. |
| Chart options | **Columns (1/2), font family/size, style variants**. There's a global default plus an optional per-song override. |
| File naming | `NN - <Title> (<Key>).pdf`. When a row has several keys: `NN.1 - <Title> (<Key1>).pdf`, `NN.2 - <Title> (<Key2>).pdf`. With the "Include the CCLI number" option (on by default) the number goes before the key in square brackets: `NN - <Title> - [<CCLI number>] (<Key>).pdf`. A Nashville number chart is picked per song like a key and named `(Numbers)`; it is requested with `style=Number` in the song's original key. |
| Output folder | `<chosen folder>/<YYYY-MM-DD>[ - <optional setlist name>]/`. The date defaults to next Sunday and can be edited. |
| Existing files | **Skip existing** (also makes "retry failed" cheap). |
| Extra outputs | None in v1: no combined PDF and no lyrics or lead sheets. |
| ToS | **Risk accepted** for personal/team use with the team's own subscriptions. Not a gate. The account-safety rules in `01` (Caveat 3) still apply in full. |
| Distribution | **Unsigned GitHub Releases** built by CI. Signing and auto-update come in a final, optional phase. |

### Deferred (backlog, not in this plan's core phases)
Paste-a-list parsing · save/load setlists · Planning Center import · combined setlist PDF · lyrics/lead-sheet downloads.

---

## 2. Newly confirmed: song search endpoint

Sources: `docs/song-search.txt` (response) and `docs/song-search-curl.txt` (full request).

```
POST https://songselect.ccli.com/api/GetSongSearchResults          ✅ confirmed (curl --data-raw)
content-type: multipart/form-data
fields: numPerPage=10, search=<text>, page=1, expandToAllSongs=false, cat=all
headers: origin: https://songselect.ccli.com
         referer: https://songselect.ccli.com/search/results?search=<urlencoded>&cat=all
         requestverificationtoken: <antiforgery token>   + the usual cookies / sec-* headers
```
It uses the same request shape as `GetLyricVideoSearchResults` (`02` §6): multipart, antiforgery token and same-origin `origin`/`referer`. In the bridge, `fetch` + `FormData` produces the multipart body, and the browser supplies cookies and `sec-*` headers.

Response envelope `payload` → `numResults`, `page`, `numPerPage`, `availableFilters[]`, `items[]`. Each item has:

| Field | Use |
| --- | --- |
| `title`, `songNumber`, `slug` | Display + the IDs for the details and PDF calls (the slug also builds the referer). |
| `authors[]` (strings) | Telling apart songs that share a title. |
| `productExists.chords` | Hide results, or mark them unavailable, when there's no chord sheet. |
| `rank`, `soundSample.audioUrl` | Optional extras (a preview button could come later). |

`availableFilters` contains `songcontent` → `ChordSheet`, which may let us filter server-side to songs that have chord charts (to be investigated). Add this section to `02` in Phase 1.

---

## 3. Architecture

```
┌──────────────────────── Tauri app ────────────────────────┐
│ Main window (React 19 + TS)                               │
│   Session bar · Setlist rows · Resolve picker ·           │
│   Chart options · Output · Progress/summary               │
│        │ invoke() / Channel<ProgressEvent>                │
│ Rust core                                                 │
│   session::  login state (profile), show/hide session win │
│   bridge::   request → session webview (eval JS),         │
│              response ← IPC callback (nonce-correlated)   │
│   api::      typed SongSelect calls + envelope parsing    │
│   throttle:: single-flight queue, jittered delay, backoff │
│   batch::    plan → details → PDFs → files, events        │
│   naming::   numbering, sanitising, folder, skip-existing │
│   db::       SQLite: song facts cache, settings, saved    │
│              set lists, activity log                      │
│        │ webview.eval(js)          ▲ invoke('bridge_reply')│
│ Session webview window ── https://songselect.ccli.com ────┘
│   (visible for login, hidden otherwise; persistent profile)
```

### The bridge (the core idea)
1. Rust builds a request `{id: nonce, method, path, query, form?, referrer, wantBytes}` and calls `eval()` on the session webview with a small bundled helper `window.__ccliBridge.run(req)`, injected as an initialization script.
2. The helper runs `fetch()` with `credentials: 'include'` and `referrer: <same-origin page>`. For POSTs it adds the `requestverificationtoken` header (read from the page, see Phase 1). The browser supplies the cookies, UA, client hints and Cloudflare state itself.
3. The result comes back through **one narrowly scoped IPC command**, `bridge_reply(id, status, contentType, body)`. JSON is sent as text and PDFs as base64.
4. Rust matches replies to `id`, ignores unknown or duplicate ids, and applies timeouts.

**Security:** IPC from a remote origin needs a Tauri capability with `remote.urls = ["https://songselect.ccli.com/*"]`. That capability grants **only** `bridge_reply`: no fs, shell or other plugins. Rust treats every reply as untrusted input (size limits, PDF magic-byte check, nonce match).

### Account-safety rules (from `01`, enforced in `throttle::`)
- Strictly one in-flight request. Each gap between requests is a random 2–5 s (3–7 s during a download batch, after SongSelect rate-limited long batches at 2–5 s), with a floor that can't be configured lower.
- On `401`, `403`, `429`, a Cloudflare interstitial (HTML where JSON or a PDF was expected), or `isSuccess:false` with an auth message: **pause the batch, re-check the profile (`signedIn`), and show the problem to the user**. Never retry automatically more than once.
- Check `GetProfileDetails.signedIn` before each batch (`Ping` returns 200 even when signed out). A single session is reused for the whole run.

---

## 4. Phases

Each phase ends with a working, committed state. Tick the boxes as we go.

### Phase 0 — Housekeeping & scaffold
- [x] Add `.gitignore` (build output, `.env*`, `*.har`, `*.raw.txt`, `docs/captures/raw/`, `.playwright-cli/`). The existing `docs/*.txt` captures were **redacted** (cookies, antiforgery tokens, JWTs, signed asset URLs → `<REDACTED>`), so they can be committed as reference and fixtures. **Convention:** save new raw captures as `*.raw.txt` or `*.har`, and redact them before renaming or committing.
- [x] Scaffold Tauri 2 + React 19 + TS + Vite (`create-tauri-app`) at the repo root (`src/` and `src-tauri/`).
- [x] Tooling: **npm** (chosen), ESLint + Prettier, `cargo fmt` + `clippy`, Vitest, `cargo test`.
- [x] GitHub Actions CI (`.github/workflows/ci.yml`): lint + test on Windows and macOS (builds come in Phase 5). _Windows job green. The macOS job has not run yet: GitHub did not assign a hosted macOS runner ("not acquired… capacity constraints")._
- [x] Default branch: **`master`** (remote already created with it; kept).

**Exit:** `npm run tauri dev` opens an empty window on Windows and macOS, and CI is green.
_Status: met on Windows (dev window opens, CI Windows job green). macOS not yet verified._

### Phase 1 — Bridge spike & API confirmation (highest risk first)
- [ ] Session window: open `https://songselect.ccli.com`, persistent data dir (Windows `data_directory`; macOS check `data_store_identifier` or the default persistent store). Confirm the login survives an app restart on **both** OSes. _Windows: login persists across restarts with the default profile (no custom data dir needed). **macOS still to test.**_
- [x] Initialization script + `bridge_reply` remote capability; Rust `bridge::request()` with nonce correlation and a timeout. _Verified end to end on Windows (Ping and GetProfileDetails through the bridge). An app ACL manifest (`build.rs`) means the remote origin can reach only `bridge_reply`._
- [x] Through the bridge: `user/Ping` → `GetSongDetails` → `GetSongChordsPdf` writes a valid PDF to disk. _Windows, signed in (`02` §10.6)._
- [x] `GetSongSearchResults` (POST + antiforgery, confirmed in §2) through the bridge. _Token source found: `profile.antiForgeryToken` from `GET /api/user/GetProfileDetails`; the site refreshes it on 409 and every 30 min (`02` §10.1). Verified live; searching a CCLI number returns that song + slug._
- [x] Record **accepted key strings** (`02` §10.4): 14 major + 14 minor strings from the site's own picker.
- [x] Record **`style` values** (`Standard`, `Number`, `DoReMiFixed`, `DoReMiMovable`), `columns` (`1`/`2` only) and the font/colour vocabulary (`02` §10.5). No capo parameter exists.
- [x] Check whether `slug` is required on `GetSongDetails`, and the PDF response's `content-type`. _`slug` **is required** (403 without it), so number rows resolve via search first. PDF is raw `application/pdf`._
- [x] Detect logged-in vs logged-out: `GetProfileDetails.payload.signedIn` (Ping is a keep-alive and returns 200 when signed out). Expired sessions show up as an `opaqueredirect` (`02` §10.2).
- [x] Update `02-songselect-endpoints.md` with all of the above (search section; mark the reqwest approach as superseded).

**Exit:** the steps above work on Windows and macOS from a dev build, and `02` is complete. **If in-webview fetch can't be made to work**, fall back to reqwest + cookie lift (the `01`/`02` design) and record why.
_Status: met on Windows. The in-webview fetch approach works, so the reqwest fallback is not needed. macOS still to verify: run `npm run tauri dev`, sign in, click **Profile**, restart, click **Profile** again._

**What Phase 1 built** (to be reshaped in Phase 2):
- `src-tauri/src/bridge/`: `bridge.js` (injected helper: `fetch` with `redirect: "manual"`, antiforgery token from `GetProfileDetails`, retry once on 409, base64 for bytes), `mod.rs` (`request()`, `diagnose()`, `bridge_reply`, reply validation), `pending.rs` (nonce correlation).
- `src-tauri/src/session.rs`: hidden session window (default persistent profile), show/hide/status commands; closing it hides it.
- `src-tauri/build.rs` + `capabilities/`: app ACL manifest; `songselect-bridge.json` grants the remote origin only `allow-bridge-reply`.
- `src-tauri/src/spike.rs` + `src/spike/SpikePanel.tsx`: throwaway investigation commands and UI (profile, ping, details, PDF, search, key probe, bundle scan). Results are echoed to the dev log via `spike_log`; `CCLI_SPIKE_SELFTEST=1` runs Profile/Ping/Diagnose at startup. **Remove these once Phase 3's UI replaces them.**

### Phase 2 — Rust core
- [x] `api::` typed models (serde) for the envelope, profile, search items, song details and products. Map errors to `ApiError { SessionExpired, Challenged, NotAuthorized(product), RateLimited, NotFound, Network, Unexpected }` (plus `Cancelled`). `opaqueRedirect` → `SessionExpired`; a fast non-envelope `403` → `Challenged`/rejected (seen when `slug` is missing). _`api/mod.rs` (models + classification), `api/client.rs` (`SongSelect` trait + throttled `BridgeClient`, `resolve_number`), `api/chart.rs` (typed `ChartOptions` → `style`/`columns`/`css`). The profile model deliberately has no token field. HTML where JSON/PDF was expected → `Challenged`._
- [x] `throttle::` single-flight queue with jitter and backoff. Unit-test it with a fake clock. _Permit-based: one permit at a time, random 2–5 s gap counted from when the previous request finished, doubling after pushback (cap 60 s), reset on success; 2 s floor can't be configured lower. `CancelToken` interrupts the wait. Tested with tokio's paused clock._
- [x] `naming::`
  - Number padding: 2 digits (3 if more than 99 rows). Multi-key rows get `NN.k` (k from 1).
  - Title sanitising for Windows and macOS (`<>:"/\|?*`, trailing dots and spaces, reserved names such as `CON`), with a length cap (100 chars for titles, 80 for setlist names).
  - Folder: `YYYY-MM-DD` + optional ` - <name>`. Next-Sunday default (strictly after today).
  - Skip-existing check (a non-empty file at the path).
- [x] `batch::` builds the plan from resolved rows, checks `GetProfileDetails.signedIn` (not `Ping`, see `02` §10.2), then for each row calls details (authorization check, default key) and then the PDF for each key, emitting `ProgressEvent { item, status, message }`. It supports cancel and pause-on-challenge. _Existing files are skipped before any request (all present → no network at all). Session/challenge/rate-limit stops the run after one profile re-check; network errors are retried once; other errors fail that item and the run continues. Files are written via `.part` + rename._
- [x] Unit tests: naming and sanitising, envelope parsing (fixtures from the captures, **redacted**), key normalisation, plan building. _76 Rust tests. Fixtures in `src-tauri/src/api/fixtures/` (lyrics stripped)._

**Exit:** `cargo test` is green, and a dev-only command downloads a hard-coded 3-song setlist into a dated folder.
_Status: met on Windows. `CCLI_DEV_SAMPLE=1 npm run tauri dev` (or the spike panel button) wrote `01 - No One (D).pdf`, `02.1/02.2 - This Is Amazing Grace (G/A).pdf` and `03 - Amazing Grace (G).pdf` to `Downloads/ccli-dev/2026-12-13 - Dev sample/`, all valid PDFs. Commands for Phase 3 are in `commands.rs` (`session_state`, `search_songs`, `get_song`, `resolve_song_number`, `default_service_date`, `preview_plan`, `download_setlist`, `cancel_download`)._
_Note: the Google Fonts `@import` URLs for the Serif/Monospace/Handwriting families are inferred from the family names in `02` §10.5; only the Open Sans one was captured._

### Phase 3 — UI: session, setlist, resolve, options
- [x] **Session bar:** logged-in state (org/person name if shown), "Log in" / "Log out", and an expired-session prompt. _`useSession` re-checks `GetProfileDetails` whenever a SongSelect page finishes loading in the session window (`session-page` event) and hides the window once sign-in completes. "Log in" opens the window on the profile's `signInUrl`; "Log out" follows `signOutUrl` in the hidden window. Both URLs must be HTTPS `*.ccli.com`. Any `sessionExpired` error elsewhere switches the bar to the expired prompt._
- [x] **Setlist form:** rows of `{ input: name | CCLI#, keys[] }`. Add, remove, drag-reorder (`@dnd-kit`). An input of digits only means a CCLI number.
- [x] **Resolve step:** name rows open a picker (title, authors, chord availability, "load more" paging). Once a match is chosen, the row shows `Title (#number)`. Number rows auto-resolve by searching the number (to get the `slug`, which `GetSongDetails` requires), then `GetSongDetails`. Resolving gets the default key and pre-selects it. _Results without a chord sheet are shown but disabled. Editing the text or "Change" un-resolves the row._
- [x] **Key picker:** multi-select from the key list confirmed in Phase 1, with the default key marked. _Minor list when the default key is minor._
- [x] **Chart options:** global columns, font family, font size and style, plus a per-row override popover. Build the `css` parameter in Rust from typed options (no raw CSS from the UI). _(CSS builder landed in Phase 2: `api/chart.rs`.)_
- [x] **Output:** folder picker (`tauri-plugin-dialog`), service date (defaults to next Sunday), optional setlist name, and a live preview of the folder and file names. _Preview comes from Rust's `preview_plan` (same code the batch uses) and marks files that already exist (will be skipped)._
- [x] Persist the last folder and chart defaults (values are sanitised on load). Now in SQLite (`db.rs`); the old `settings.json` is imported once.

Also in this phase:
- Bridge waits (up to 20 s) for a SongSelect page to finish loading before running a request, so the startup login check no longer races the session window.
- Phase 1 spike code removed (`spike.rs`, `SpikePanel.tsx`, the bridge's `diagnose`). Dev builds log one line per bridge request (method, path, status, timing; no query strings or bodies). The 3-song sample is still available with `CCLI_DEV_SAMPLE=1`.

**Exit:** a user can log in, build and resolve a 5-song setlist with several keys, and see the exact file names that will be written.
_Status: built and covered by component/unit tests (13 frontend, 75 Rust). Live on Windows: the app starts and the session bar's login check goes through the bridge (one `GetProfileDetails` call). **Still to do by hand:** the full walkthrough (log in/out, 5 rows mixing names and numbers, several keys, per-song options, folder/date/name preview) on Windows and macOS._

### Phase 4 — Batch run, progress, recovery
- [x] "Download all" button, enabled only when every row is resolved and has at least one key. _Also needs a folder, a valid plan and a signed-in session; the reason is shown next to the button. Notes when every file already exists (nothing will be requested)._
- [x] Progress view fed by a `Channel`: per-item state (queued, downloading, done, skipped, failed) with an overall bar. _The `started` event now carries the file names, so every item is labelled from Rust's own plan. The setlist, chart options and output fields are locked while a run is going._
- [x] Cancel. Automatic pause on challenge or expired session, with "log in and continue". _Pause = the batch stops (Phase 2) and the panel explains why. Expired session → the session bar switches to the expired prompt and the panel offers "Log in", then "Continue". Challenge/rate limit → "wait a few minutes", then a manual "Continue". Nothing retries automatically._
- [x] Summary: counts, failed items with reasons, **"Retry failed"** (skip-existing makes this safe), and "Open folder". _"Continue" and "Retry failed" re-run the same setlist snapshot. "Open folder" calls `open_output_folder`, which only opens the last run's folder (no path comes from the UI)._
- [x] Warn up front when `products.chords.authorized` is false or `exceededMaxUniqueSongCount` is true. _Listed above the Download button from each row's resolve-time `chordsProblem`; the batch still re-checks details and fails just those items._
- [ ] Manual QA pass on Windows and macOS with a real setlist.

**Exit:** a real Sunday setlist downloads end to end on both OSes, and the failure paths have been checked: kill the session mid-run, use a bad CCLI number, and pick an unauthorized product.

### Phase 5 — Packaging & team release (unsigned)
- [x] `tauri-apps/tauri-action` workflow on tag push builds Windows (`.msi` + NSIS `.exe`) and macOS (universal `.dmg`) and attaches them to a GitHub Release. _`.github/workflows/release.yml`: `v*` tags → a published Release (created first by a `release` job; each build attaches its installers when it finishes); a manual run builds the same installers as workflow artifacts without a release. It checks first that the tag matches the app version. macOS gets an ad-hoc signature (`bundle.macOS.signingIdentity: "-"`) so Apple Silicon doesn't call the unsigned app "damaged". NSIS installs per-user (no admin)._
- [x] App icon, product name and version taken from a single source. _Version: `package.json` only. `tauri.conf.json` has `"version": "../package.json"`, `scripts/sync-version.mjs` copies it into `Cargo.toml`/`Cargo.lock` (run by `npm version`; `npm run version:check` in CI), and Vite injects it into the UI (shown under Output & chart defaults). Icon: `app-icon.svg` (UI accent/paper/ink colours) → `npm run icons`. Product name: `productName` in `tauri.conf.json`._
- [x] `README` for the team: install, the SmartScreen "More info → Run anyway" and macOS "Open Anyway" / right-click → Open / `xattr` steps, how to log in, and the basic workflow. _Plus maintainer release steps._
- [x] Release v0.1.0. _First published as v0.1.1 (v0.1.0's release run never started while GitHub Actions was stalled). Released 2026-12-07 before the Phase 4 manual QA, with the macOS build untested; the release notes say so. v0.1.2 (2026-12-07) fixes the macOS login; the fix isn't verified on a Mac yet. v0.2.0 (2026-12-07): team feedback features, saved lists and listen links, also before the manual QA._

**Exit:** a team member installs from the Release on a clean machine and downloads a setlist.
_Status: built. `npm run tauri build` produces both Windows installers locally. The macOS build and the clean-machine install are still to verify; the release workflow hasn't run on GitHub yet._

### Phase 6 — Optional: signing & auto-update
- [ ] Apple Developer ID signing + notarization in CI.
- [ ] Windows code signing (OV certificate or Azure Trusted Signing).
- [ ] `tauri-plugin-updater` with signed update manifests on GitHub Releases.

### Backlog (after v1)
Paste-a-list parser · ~~save/load named setlists~~ (done: Saved Lists tab) · Planning Center Services import · combined setlist PDF · lyrics/lead-sheet downloads · sound-sample preview in the picker.

---

## 5. Risks & mitigations

| Risk | Mitigation |
| --- | --- |
| Remote-origin IPC is a security surface | One command only, nonce-checked, size-limited, validated in Rust; no other permissions for that origin. |
| Persistent sessions behave differently on WebView2 and WKWebView | Phase 1 tests restart persistence on both OSes before any UI work. |
| Antiforgery token source or lifetime is unclear | Phase 1 investigation. The bridge re-reads the token from the page on a 400 or 403 before giving up. |
| SongSelect changes endpoints | Typed parsing with clear "unexpected response" errors. Captures are kept (redacted) as test fixtures. |
| Account flagged for automation | Single-flight requests, human pacing, stop-on-challenge, and a real browser session (`01` Caveat 3). |
| Secrets in the repo | Raw captures gitignored from Phase 0. Fixtures redacted. No cookies are ever logged. |
| Unsigned builds put off the team | README walkthrough now, Phase 6 later. |

---

## 6. Progress log

| Date | Commit(s) | Summary |
| --- | --- | --- |
| 2026-12-07 | `34689c7` | Docs 01–03 committed. |
| 2026-12-07 | `8610126` | Phase 0: Tauri 2 + React 19 scaffold, ESLint/Prettier/Vitest, cargo fmt/clippy/test, CI (Windows ✅, macOS runner not acquired), `.gitattributes` for LF. npm chosen (pnpm shim broken locally). Branch stays `master`. |
| 2026-12-07 | `975da6f` | Phase 1: SongSelect bridge (session webview + injected fetch helper + `bridge_reply` remote capability), spike commands and panel. Antiforgery source, login detection, key strings, chart styles and CSS builder found in SongSelect's frontend code. |
| 2026-12-07 | `aaf40c8` | Phase 1 live results on Windows, signed in: PDF download, details, search, number→slug via search, login persists across restart. `slug` required on `GetSongDetails`. |
| 2026-12-07 | `8359762` | Phase 2: `api`, `throttle`, `naming`, `keys`, `batch`, `commands`; 76 Rust tests; dev 3-song sample downloaded live on Windows. |
| 2026-12-07 | `e1db030` | Phase 3: session bar, setlist editor with drag-reorder, song picker, key picker, chart options (global + per song), output panel with live file-name preview, persisted settings; bridge readiness gate; spike removed. |
| 2026-12-07 | `26ada5b` | Phase 4: Download all, progress panel (per-item status, overall bar, cancel), pause/continue on expired session or pushback, summary with Retry failed and Open folder, up-front chord-chart warnings; `started` event carries file names; `open_output_folder` command. 75 Rust + 26 frontend tests. |
| 2026-12-07 | `06b304f` | Phase 5: release workflow (draft Release on `v*` tags, artifacts on manual runs), app icon from `app-icon.svg`, version single-sourced from `package.json` with `sync-version.mjs` + CI check, version shown in the UI, team install/usage README. |
| 2026-12-07 | `65aed5e` | Release v0.1.0 tagged (its release run never started). |
| 2026-12-07 | `06dc438` | Release workflow publishes the release automatically; installers are attached as each build finishes. |
| 2026-12-07 | `eab37ca` | Release v0.1.1, the first published release (Phase 4 manual QA and macOS not yet done). |
| 2026-12-07 | `5505077` | macOS login fix: allow about:/blob:/data: sub-frame navigations (login bot-check) and send a Safari user agent. |
| 2026-12-07 | `9c7388f` | Release v0.1.2 (macOS login fix, not yet verified on a Mac; Phase 4 manual QA not yet done). |
| 2026-12-07 | `feat/qol-improvements` | Team feedback: batch downloads spaced 3–7 s (rate limits at 2–5 s); Nashville chart picked per song next to the keys (`(Numbers)`); "Show chords" in the lyrics pane from `GetSongChordsHTML`; CCLI number in file names (option, on by default). 86 Rust + 46 frontend tests. Not yet tested by hand in the running app. |
| 2026-12-07 | `feat/sqlite-store` | Local SQLite database (`rusqlite`, bundled): song facts cached by CCLI number (no lyrics, charts or account data), settings moved from `tauri-plugin-store` (old `settings.json` imported once), saved set lists, activity log of SongSelect requests (method, path, status, timing only), cache use, saves and downloads. Top-bar tabs **Set List · Saved Lists · Logs**; **New** and **Save list** in the Setlist pane header. A cached slug skips the search when adding by CCLI number; opening a saved list makes no requests for cached songs, which show a "Cached" badge with **Refresh from SongSelect**. 96 Rust + 59 frontend tests. Not yet tested by hand in the running app. |
| 2026-12-07 | `feat/song-links` | Spotify and YouTube buttons next to a song's title open a search in the browser for "title + first writer" (`open_song_link`; no SongSelect requests). Matching via CCLI's Rehearse API was tried and dropped: SongSelect calls it with a Bearer token of unknown origin. |
| 2026-12-07 | `chore: release v0.2.0` | Release v0.2.0 (minor: saved lists, song cache and activity log, per-song Nashville chart, show chords, CCLI number in file names, slower batch pacing, Spotify/YouTube buttons, New list with confirm bar). Still before the Phase 4 manual QA; macOS not verified on a Mac. |
