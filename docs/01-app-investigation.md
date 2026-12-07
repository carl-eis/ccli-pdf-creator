# 01 — App Investigation: CCLI SongSelect Batch Chord-Chart Downloader

_Status: paused 2026-12-07. Resume from "Where we left off"._

## Goal

A desktop app that helps worship team musicians download chord chart PDFs from CCLI SongSelect.

- A form where the user adds rows. Each row is either a **song name (search term)** or a **CCLI song number**, plus the **key(s)** wanted.
- Once the list is complete, the user clicks one button. The app downloads every chord chart PDF, **numbered in setlist order**, into a chosen folder.
- The user has their own SongSelect login.

### Tech stack (decided by user)
- Backend: **Rust**
- Desktop shell: **Tauri** (v2)
- Frontend: **modern React** (React 19 + TypeScript + Vite)

## Feasibility assessment

**Feasible, with two caveats.** Rust, Tauri and React suit this well. Search, transposition, numbering and batching are routine. The hard part is getting to SongSelect: there's **no public API**, so the app has to act like a logged-in browser.

### Caveat 1 — SongSelect Terms of Use (still to check)
- Read SongSelect's current Terms of Use **before** relying on automation. Many subscription content sites forbid robots or scraping. We haven't checked CCLI's exact wording yet.
- These choices keep the app close to normal personal use, whatever the terms say:
  - The user logs in personally with their own subscription.
  - Downloads happen only when the user clicks.
  - Requests go one at a time with a delay, at roughly the speed a person would work.
  - Nothing is redistributed, and no SongSelect content is cached: no lyrics, chord charts or PDFs. The app keeps a local SQLite database (`db.rs`) with only **facts about a song** keyed by CCLI number (title, slug, authors, original key), plus the user's own settings, saved set lists and an activity log. Anything that depends on the account (whether the plan allows chord charts) is always asked live, and the cache never triggers background requests.
- If the terms clearly forbid automation, stop and reconsider.
- Chord charts and transposition need a **paid tier** (Basic is believed to be lyrics-only). Confirm that the user's plan includes chord sheets.

### Caveat 2 — Authentication
- Login goes through CCLI's account system, which likely uses OAuth/OIDC redirects and may add a CAPTCHA or MFA. Recreating it in raw Rust HTTP calls would be fragile.
- **Recommended approach:** open a Tauri webview on the real SongSelect login page, let the user sign in, then read the session cookies and give them to the Rust `reqwest` client. This avoids CAPTCHA and MFA problems and the app never stores a password.
  - Tauri 2 has recently added APIs for reading webview cookies. Prototype this first and check the exact API in the current Tauri version.
- **Fallback:** save credentials with the `keyring` crate and script the login. This is more brittle.

### Caveat 3 — Bot detection & account safety
- We are a **legitimate, paying customer** using a **low-usage convenience tool**. The goal is not to defeat bot detection but to stay **indistinguishable from the user's own normal browser**, so the account is never flagged as a scraper or banned.
- Rules that keep the app looking like a real, logged-in human:
  - **Reuse the user's real session** — log in through SongSelect's own page (webview), then replay those exact cookies (including `cf_clearance` and the affinity/routing cookies) rather than scripting a fresh login.
  - **Send genuine browser headers** — a real `User-Agent`, the `sec-ch-ua*` and `sec-fetch-*` client hints, and a same-origin `referer`/`origin`, matching what a real browser sends (captured in `docs/02-songselect-endpoints.md`).
  - **One request at a time, at human pace** — no parallel downloads, no bursts, no retry storms.
  - **Keep the session warm instead of re-creating it** — hold one cookie jar + antiforgery token across the whole setlist; only re-authenticate when `user/Ping` shows the session is dead.
  - **Stop, don't hammer** — if requests start coming back challenged (Cloudflare interstitial, missing/expired `cf_clearance`, `4xx`/`429`), surface it to the user and pause rather than retrying into a ban.
- Design goal to carry through every request: behave exactly like the user browsing SongSelect manually, just automated one download at a time.

## Proposed architecture

```
React 19 + TS + Vite (Tauri 2 frontend)
  ├─ Setlist form: rows of { query | CCLI#, keys[] }
  ├─ Resolve step: name search → pick the exact song from the results
  ├─ Options: chart style, output folder
  └─ Progress view (streamed events)
        │ invoke() / Channel
Rust backend
  ├─ session: cookie jar from the webview login (reqwest + cookie_store)
  ├─ search(query) → Vec<SongMatch>
  ├─ song_details(ccli#) → title, available/default keys
  ├─ download_chart(ccli#, key, opts) → bytes
  └─ run_batch(items, folder) → one at a time, throttled, retries, progress events
```

File naming example: `01 - Way Maker (E).pdf`, `02 - Goodness of God (Ab).pdf`.

### Design points
1. **A name search can match several songs** (same title, different songwriters). Every name entry needs a confirmation step before the batch runs. A CCLI number skips it.
2. **Validate keys** against the song's real key list. Each song defaults to its original key.
3. **Chord chart options** (notation, capo, columns, layout) are probably settings on the download request. Plan one global setting with optional per-song overrides.
4. **Partial failures:** finish the batch, report which items failed, and offer a retry.

## Critical first step: endpoint investigation

The project depends on finding the actual requests SongSelect makes for:
- song search
- song details (title, available keys)
- chord chart view and transposition
- PDF download (and its parameters: key, chart options)

Plus which cookies/headers those requests need.

Two ways to find them:
- **Option A (manual):** In a browser, open DevTools → Network, search for a song, change the key on its chord chart and download it. Then export the log as a `.har` file. **Remove cookie and authorization headers before sharing it.**
- **Option B (playwright-cli, attempted):** Claude drives a visible browser after the user logs in, and reads requests with `playwright-cli requests` / `request <n>` / `response-body <n>`.

Once the endpoints are known, write a small Rust test program (`reqwest` + cookie jar) to confirm search → details → PDF download works before building the UI.

## Open questions for the user
1. **Multiple keys for one song:** should the files share a number (`03 - Song (G).pdf`, `03 - Song (A).pdf`) or get separate numbers?
2. **Who uses this:** just the user's team, or designed so other churches can use it with their own accounts?
3. **Chart options:** do musicians need Nashville numbers or capo charts, or only standard chords in the chosen key?
4. **Subscription tier:** does the account include chord sheets and transposition?

## Where we left off

- The user has `playwright-cli` installed (global, via mise Node 24.21.0). Useful commands:
  - `playwright-cli -s=songselect open <url> --headed --persistent`
  - `requests`, `request <n>`, `response-body <n>`, `cookie-list --domain=...`, `state-save <file>`
  - On Windows PowerShell, URLs containing `&` need `playwright-cli --% goto "..."`.
- Claude opened a headed, persistent session named **`songselect`** at `https://songselect.ccli.com` (it ran from the session scratchpad directory, so the `.playwright-cli/` snapshot/log files are there, not in this repo).
- **The user reported "that didn't work"**, but the reason wasn't recorded (maybe the window didn't appear, or login failed or was blocked). **When resuming, ask what went wrong first.**
- Possible next tries, depending on what failed:
  - Window not visible → retry `open` with `--browser=chrome` or `--browser=msedge`, or check `playwright-cli list`.
  - Login blocked in the automated browser (bot detection) → attach to the user's own browser instead: `playwright-cli attach --cdp=chrome`/`msedge`, or the Playwright extension (`attach --extension=chrome`). Or fall back to Option A (manual HAR export).
- Clean up any leftover session with `playwright-cli -s=songselect close` (or `playwright-cli close-all`).
- The repo is not yet a git repo, and no app scaffolding exists yet. Claude offered to set up the empty Tauri 2 + React project.

## Plan once unblocked
1. Ask what went wrong; get an authenticated browser session working (or a sanitized HAR).
2. Read SongSelect Terms of Use and confirm the subscription tier.
3. Run one song end to end: search, open chord chart, change key, download PDF. Record the endpoints.
4. Write up the endpoints and required cookies/headers in `docs/02-songselect-endpoints.md`.
5. Rust test program confirming headless download with the session cookies.
6. Set up the Tauri 2 + React 19 app; implement the login webview → cookie handoff.
7. Build the setlist form, resolve step, batch downloader with progress, and numbered output.
