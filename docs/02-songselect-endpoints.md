# 02 — SongSelect API: Endpoints & Request Patterns

_Status: updated 2026-12-07 — now covers 7 captured requests (was 2)._

This document extrapolates the request patterns we'll build the Rust `reqwest` client around. It supersedes the "Critical first step" section of `01-app-investigation.md` for everything now confirmed.

Source captures: `docs/prompt.txt` (PDF + lyric-video search) and `docs/more-api-details.txt` (song details, chord HTML, ping, rehearse).

> **Sensitivity:** some raw captures contained **live session tokens** (JWT, antiforgery, Cloudflare clearance). Real values are **not reproduced here** — placeholders like `<REDACTED>` are used. Never commit real cookie values to git.

---

## 0. Confirmed vs inferred

| Item | Status |
| --- | --- |
| Base URL + API response envelope | ✅ confirmed |
| PDF download endpoint + parameters | ✅ confirmed (`GetSongChordsPdf`) |
| Chart HTML endpoint + parameters | ✅ confirmed (`GetSongChordsHTML`) |
| Chart style → CSS injection mechanism | ✅ confirmed (decoded CSS payload) |
| Song details / default key / subscription flags | ✅ confirmed (`GetSongDetails`) |
| Session health check | ✅ confirmed (`user/Ping`) |
| Lyric-video search endpoint + form fields | ✅ confirmed (`GetLyricVideoSearchResults`) |
| Cookie names & auth roles | ✅ confirmed (names & roles; values redacted) |
| Multitrack metadata via rehearse API | ✅ confirmed (separate host, tangential) |
| Chord-chart **song search** endpoint | ⛔ **still unknown** — capture still needed |
| PDF is raw bytes (not JSON envelope) | ⚠️ inferred, likely |

---

## 1. Base conventions

### Base URL & endpoint naming
`songselect.ccli.com` API calls live under `https://songselect.ccli.com/api/`. Endpoints are **PascalCase verbs with no version prefix**, e.g.:

- `GetSongDetails`
- `GetSongChordsHTML`
- `GetSongChordsPdf`
- `GetLyricVideoSearchResults`
- `user/Ping`

There is a **second host**, `https://rehearse-api.ccli.com/api/…`, which serves multitrack/arrangement metadata (kebab-case, different envelope — see §7).

### Standard response envelope (songselect, JSON endpoints)
```json
{
  "payload": { /* endpoint-specific */ },
  "isSuccess": true,
  "publicStatusMessages": [],
  "publicStatusMessage": "",
  "internalStatusCode": null,
  "internalStatusMessage": null
}
```
Treat a request as successful when `isSuccess` is `true` **and** `payload` is present; surface `publicStatusMessage`/`publicStatusMessages` when non-empty.

Two exceptions:
- `user/Ping` returns the **plain string** `"Ping"` (not an envelope).
- `GetSongChordsPdf` returns the **PDF bytes** directly (inferred, not JSON).
- `rehearse-api.ccli.com` has its **own** envelope (see §7).

### Auth model — cookies, not headers
There is **no `Authorization` header**. Authentication travels in cookies (see §2). The single most important cookie is `CCLI_JWT_AUTH`.

### GET vs POST split
- **GET reads** (`GetSongDetails`, `GetSongChordsHTML`, `GetSongChordsPdf`, `user/Ping`) are authenticated by cookies alone, plus a correct `referer`.
- **POST write/search** (`GetLyricVideoSearchResults`) additionally require `requestverificationtoken` (ASP.NET antiforgery), `origin`, and `multipart/form-data`.

---

## 2. Authentication & session cookies

Observed cookie set (names confirmed; values redacted):

| Cookie | Role |
| --- | --- |
| `CCLI_JWT_AUTH` | **The auth token.** Signed JWT issued by `profile.ccli.com`. What the app must capture after webview login. |
| `cf_clearance` | Cloudflare bot-detection clearance. Likely required or `/api/` paths get challenged. Has an expiry. |
| `.AspNetCore.Antiforgery.*` | ASP.NET Core antiforgery cookie (name ends in a per-app instance ID). Half of the CSRF pair. |
| `ARRAffinity` / `ARRAffinitySameSite` | Azure App Service sticky-session cookies — replay so requests stay on one instance. |
| `TiPMix` | Azure App Service routing. |
| `x-ms-routing-name` | Azure App Service routing (`self`). |

### JWT payload (decoded claims, values redacted)
```
{ PersonId, OrganizationId, OrganizationName, AuthToken,
  PersistLogin, exp, iss:"profile.ccli.com", aud:".ccli.com" }
```
The webview login leaves a fully self-contained session token in the cookie jar; the Rust client just lifts `CCLI_JWT_AUTH` after login — no password handling.

### Session health check
`GET /api/user/Ping` → `"Ping"` is the cheap way to confirm a cookie jar is still valid before/after a batch. Use it in the prototype.

### CSRF (antiforgery) pair
ASP.NET antiforgery uses a **cookie + token pair**. The header token is the value ASP.NET injects into the page as the hidden `__RequestVerificationToken` form field. For POST endpoints the app must:
1. Read the `.AspNetCore.Antiforgery.*` **cookie** after login.
2. Fetch a page containing the hidden `__RequestVerificationToken` and extract its **value**.
3. Send both on POST requests.
(To verify in the prototype: is the header token stable across requests in a session, or re-read per page load.)

### Bot detection & request hygiene (account-safety principle)

We are an **authenticated, paying customer** running a **low-usage convenience tool**. The aim is not to defeat detection but to stay **indistinguishable from the user's own browser**, so a legitimate session is never misread as a scraper and flagged/banned. Principles the Rust client must follow:

- **Replay the browser's own session, never re-login.** Use the cookies captured from the user's logged-in webview — including `cf_clearance` and the Azure affinity/routing cookies — instead of scripting a fresh login that a bot system is more likely to challenge.
- **Genuine, consistent headers on every request:**
  - `user-agent` — one real UA string, unchanged across the session.
  - `sec-ch-ua` / `sec-ch-ua-mobile` / `sec-ch-ua-platform` — matching client hints.
  - `sec-fetch-dest` / `sec-fetch-mode` / `sec-fetch-site` — mirroring the capture (`empty` / `cors` / `same-origin`).
  - `accept` / `accept-language` — as captured.
  - `referer` on GETs; `referer` + `origin` on POSTs — always same-origin (see §3–§6).
- **`cf_clearance` is IP+UA-bound.** Keep the same IP and UA it was issued for, or expect a fresh Cloudflare challenge. On an interstitial or expired clearance, **stop and surface it to the user** instead of retrying into a ban.
- **Human pacing.** Strictly one request at a time with a human-scale delay; never parallelize the batch; cap retries and back off on `4xx`/`429`/challenge responses.
- **Keep the session warm, not re-created.** Maintain one cookie jar + antiforgery token for the whole setlist; re-check `user/Ping` to confirm liveness rather than re-authenticating per song.

---

## 3. Song details (the missing key-list endpoint — now captured)

```
GET https://songselect.ccli.com/api/GetSongDetails?songNumber=7188354&slug=no-one
```
Cookie-auth GET; no antiforgery/origin. `slug` is the kebab-case title (`no-one` from "No One"); **unverified** whether it is required or just cosmetic.

### Fields relevant to the app
| Field | Example | Use |
| --- | --- | --- |
| `title` / `slug` | `"No One"` / `"no-one"` | Display + slug for further calls. |
| `ccliSongNumber` | `"7188354"` | Canonical ID for download. |
| `defaultKey` | `["D"]` | The song's original key (array; usually one entry). |
| `authors[]` | `{label, searchQuery}` | Display disambiguation for name collisions. |
| `products.chords.authorized` | `true` | **Subscription gate** — whether chord charts are allowed (see below). |
| `lyrics[]` / `lyricsPreview` | `{partLabel, partType, partTypeNumber, lyrics}` | Optional preview; not needed for download. |
| `translations[]` | `{title, language, songNumber, slug}` | Other-language versions (own song numbers). |

Full payload also contains `bpm` (empty string here), `resources`, `catalogs[]`, `copyrights`, `administrators[]`, `themes[]`, `media[]`, `discoverSongs[]`.

### `products` — the subscription gate
Each product is `{ exists, authorized, noAuthReason, url, exceededMaxUniqueSongCount }`. The captured account shows:

| Product | authorized | Meaning for us |
| --- | --- | --- |
| `chords` | `true` | ✅ Chord charts are on this plan. |
| `lyrics` | `true` | ✅ Lyrics. |
| `lead` | `true` | ✅ Lead sheets. |
| `general` | `true` | ✅ General song data. |
| `multitracks` | `true` | ✅ Multitracks (loopcommunity URL). |
| `chordPro` | `false` (`noAuthReason:1`) | ⛔ ChordPro format not authorized. |
| `vocal` | `false` (`noAuthReason:1`) | ⛔ Vocal/audio not authorized. |

This resolves `01` **Open question #4**: chord sheets and transposition **are** covered by this account. The app should check `products.chords.authorized` (or `products.chordPro.authorized` if we ever want raw ChordPro) and warn the user if a requested product is not on their plan.

### Key handling & "validate keys"
- `defaultKey` gives the original key; transposition is a **free-form** parameter (`key=D`, `key=G` work in the HTML/PDF endpoints). No server-side "list of available keys" was observed.
- Therefore "validate keys" (from `01`) becomes a **local** check against the 12 canonical keys, defaulting to `defaultKey`.
- Casing: **songselect uses uppercase keys** (`D`, `G`); `rehearse-api` and lyric-video search use lowercase (`d`, `f`). Normalize consistently.

---

## 4. Chord chart HTML (the on-screen view)

```
GET https://songselect.ccli.com/api/GetSongChordsHTML?songNumber=7188354&key=D&style=Standard&columns=2&enableFontCustomization=1
```
Returns the JSON envelope with `payload` = a **full HTML string** (52 KB): an embedded `<style>` block plus the rendered ChordPro→HTML chart. Parameters are identical to the PDF endpoint **minus** `css` and `activityType`:

| Param | Example | Meaning |
| --- | --- | --- |
| `songNumber` | `7188354` | CCLI song number. |
| `key` | `D` / `G` | Transposed key (uppercase). |
| `style` | `Standard` | Chart layout style. |
| `columns` | `2` | Number of columns. |
| `enableFontCustomization` | `1` | Enables the injected CSS. |

The HTML's stylesheet is the ChordPro→HTML renderer CSS (`ChordSheet_v21.css` per its header comment). Observed classes confirm the chart structure, useful if we later parse chords out of the HTML:

- `.cproSongHeader`, `.cproSSLogo`, `.cproTitleLine` — title/header
- `.cproSongSection`, `.cproDirection` / `.cproDirectionWrapper` — Verse/Chorus/etc. labels
- `.cproSongLine`, `.chord` / `.chordLyrics` / `.chordWrapper` — lyric lines with chord names
- `.cproComment`, `.lyricsOnly`, `.chordsOnly`, `.twoColumn`, `.cproPageBreak` — layout variants

**Takeaway:** the PDF is generated **from this HTML** server-side. If we ever need to avoid `GetSongChordsPdf` edge cases, `GetSongChordsHTML` gives us the same content to render/print locally (e.g. via Tauri's webview). For phase 1, `GetSongChordsPdf` remains the simplest download path.

---

## 5. PDF download

```
GET https://songselect.ccli.com/api/GetSongChordsPdf
```

### Query parameters

| Param | Example | Meaning | Notes |
| --- | --- | --- | --- |
| `songNumber` | `7188354` | CCLI song number | The primary key. |
| `key` | `G` | Transposed key | **Uppercase**; see §3 key handling. |
| `style` | `Standard` | Chart style | Likely `Standard` + others unknown (possibly `Nashville`, `Simplified`, `Capo`). |
| `columns` | `2` | PDF columns | Integer; 1–2. |
| `activityType` | `downloaded` | Usage/analytics flag | Probably also `viewed` / `printed`. Replay `downloaded` for a real download. |
| `enableFontCustomization` | `1` | Enables CSS payload | Keep `1` + `css` for custom fonts. |
| `css` | URL-encoded `<style>…</style>` | Injected chart styling | See below. |

### The `css` parameter — how chart options work
A fully URL-encoded `<style>` block injected by the frontend. Decoded, it customizes exactly the same classes §4 exposes:

```css
<style>
  @import url('https://fonts.googleapis.com/css2?family=Open+Sans:ital,wght@0,400;0,700;1,400;1,700&display=swap');
  body { font-size: 1.000em; }
  .cproComment   { font-size: 1.000em !important; color: #000000 !important;
                   background-color: rgba(0,0,0,0) !important;
                   font-family: 'Open Sans', 'Verdana', sans-serif !important; }
  .cproSongLine  { font-size: 1.000em !important; color: #000000 !important;
                   background-color: undefined !important;                    /* quirk: unset option */
                   font-family: 'Open Sans', 'Verdana', sans-serif !important; }
  .chord         { font-size: 1.000em !important; color: #000000 !important;
                   line-height: 1em; background-color: rgba(0,0,0,0) !important;
                   font-family: 'Open Sans', 'Verdana', sans-serif !important; }
  .cproDirection { font-size: 1.000em !important; color: #000000 !important;
                   background-color: rgba(0,0,0,0) !important;
                   font-family: 'Open Sans', 'Verdana', sans-serif !important; }
</style>
```

Interpretation:
- `font-size: 1.000em` = the user's **font scale** (1.0 = default).
- `color: #000000` = text/chord color; `background-color: rgba(0,0,0,0)` = transparent background.
- `font-family` = chart font (default Open Sans + fallbacks).
- The one `undefined` on `.cproSongLine` is a frontend quirk (option not set) — treat "no background" as transparent.

**Design takeaway:** chart options (font, size, color, background, columns, style) map **directly onto** `css` / `columns` / `style` / `enableFontCustomization`. No separate settings endpoint — the Options screen just assembles this URL.

### Referer + headers
```
https://songselect.ccli.com/songs/{songNumber}/{slug}/viewchordsheet   (e.g. …/7188354/no-one/viewchordsheet)
```
Standard browser headers + cookie jar, no antiforgery/origin (it's a GET).

---

## 6. Search (lyric videos) — the only search captured

```
POST https://songselect.ccli.com/api/GetLyricVideoSearchResults
```

> ⚠️ This is the **lyric-video** search, not the chord-chart song search the app needs. It is confirmed because it demonstrates the search **shape** (multipart + antiforgery + envelope) plus the `songNumber`/`key` fields. The song search endpoint is still to be captured (§8).

### Request
`content-type: multipart/form-data; boundary=----WebKitFormBoundary…`, fields:

| Form field | Example | Meaning |
| --- | --- | --- |
| `searchText` | `Yahweh no one` | Query string. |
| `page` | `1` | 1-based page. |
| `numPerPage` | `20` | Page size. |
| `sortBy` | `` (empty) | Sort column; empty = relevance. |
| `sortByDirection` | `asc` | `asc` / `desc`. |

Plus cookies and: `origin: https://songselect.ccli.com`, `requestverificationtoken: <token>`, and
`referer: https://songselect.ccli.com/search/results?search={urlencoded}&cat=all`.

### Response
Envelope with `payload`: `searchText, count, pageSize, currentPage, hasNextPage, hasPreviousPage, pageCount, lyricVideos[]`, `availableFacets[]`, `appliedFilters[]`. Each `lyricVideos` item: `multitrackId, songNumber, title, subtitle, key, timeSignature, bpm, contributorNames[], themes[], tagNames[], leadVoiceGender, modifiedDate, …, arrangementType, lyricPreview`.

Relevant to our app: `songNumber`, `title`, `key`, `themes`. Pagination fields allow paging when a name matches many results. The `list=` values seen in `GetSongDetails` (`list=contributor_…`, `list=theme_…`, `list=catalognames_…`) hint at the filter vocabulary but not the song-search endpoint itself.

---

## 7. Rehearse API (separate host — tangential)

```
GET https://rehearse-api.ccli.com/api/songs?cclisongnumber=7188354&page=1&limit=5&countrycode=GB
```
A second service with its **own** envelope:
```json
{ "payload": [ … ], "params": { "page":1, "limit":5, "search":"*", "cclisongnumber":"7188354", "countrycode":"GB", "format":"full" }, "total": 4, "totalPages": 1, "release": "2026-01-13T…" }
```
Each item: `rehearseSongId` (`ccli-looppt-multitrack`), `otherIds{ccliSongNumber,loopSongId,multitrackId,…}`, `title`, `authors[]`, `source` (`mastertracks` / `premiumtracks` / `communitytracks` / `enhancementtracks`), `key` (lowercase), `bpm`, `leadVoice`, `modified`, `duration`, `timeSignature`, `albumArtwork` (signed URL), `producerName/Id`, `artistName`, `albumTitle`, `sourceLabel`, `availability{free,rehearse,rehearsePlus,rehearsePlusDemo}`.

Not needed for chord-chart download, but useful if we later want BPM/time-signature/arrangement info, or a cross-check that a `ccliSongNumber` resolves to real multitracks. Kebab-case URL and lowercase keys — don't reuse songselect conventions here.

---

## 8. What this changes for the plan

1. **Everything needed for download is now captured** — the only remaining unknown is **song search** (name → `ccliSongNumber` + `slug`).
2. **Login handoff is concrete:** after webview login the Rust client needs `CCLI_JWT_AUTH` (+ affinity/routing/Cloudflare cookies) and, for POSTs, the antiforgery token. `user/Ping` validates the session.
3. **Subscription check is server-side:** read `products.chords.authorized` (and/or `chordPro`) before a batch, and warn on `noAuthReason`.
4. **Chart options are URL parameters**, not a settings call — the Options screen maps UI values → `css`/`columns`/`style`/`enableFontCustomization`.
5. **Key validation is local** (12 canonical keys), defaulting to `GetSongDetails.defaultKey`; normalize uppercase for songselect calls.
6. **File naming needs normalized keys** and should tolerate the `defaultKey` being an array.

## 9. Next steps

1. Capture the **chord-chart song search** endpoint (type a name in the main SongSelect search box — not lyric video). Expect a `GetSongSearchResults`-style POST reusing §6's multipart + antiforgery shape. This is the last missing endpoint.
2. Confirm whether the antiforgery token is reusable across requests in a session.
3. Write the Rust `reqwest` + `cookie_store` spike: `Ping → GetSongDetails → GetSongChordsPdf` for one song, replaying cookies + UA, writing the PDF to disk.
4. Update this document once the song search is captured.
