//! Phase 1 spike commands: exercise the bridge against the real SongSelect API
//! and report what comes back, so we can confirm endpoints and parameters.
//!
//! These return summaries for display, never cookie or token values. They will
//! be replaced by the typed `api::` layer in Phase 2.

use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, Runtime};

use crate::bridge::{self, Body, BridgeRequest, BridgeResponse, page_url, truncate};

/// Chart CSS as captured from the SongSelect frontend (default options).
const DEFAULT_CHART_CSS: &str = "<style>
      @import url('https://fonts.googleapis.com/css2?family=Open+Sans:ital,wght@0,400;0,700;1,400;1,700&display=swap');


          body{
            font-size: 1.000em;
          }


      .cproComment{
        font-size: 1.000em !important;
        color:#000000 !important;
        background-color: rgba(0,0,0,0) !important;
        font-family: 'Open Sans', 'Verdana', sans-serif !important;
      }

      .cproSongLine{
        font-size: 1.000em !important;
        color: #000000 !important;
        background-color: undefined !important;
        font-family: 'Open Sans', 'Verdana', sans-serif !important;
      }
      .chord{
        font-size: 1.000em !important;
        color: #000000 !important;
        line-height: 1em;
        background-color: rgba(0,0,0,0) !important;
        font-family: 'Open Sans', 'Verdana', sans-serif !important;
      }
      .cproDirection{
        font-size: 1.000em !important;
        color: #000000 !important;
        background-color: rgba(0,0,0,0) !important;
        font-family: 'Open Sans', 'Verdana', sans-serif !important;
      }
      </style>";

/// Pause between requests in multi-request spike commands (human pace).
const PROBE_GAP: Duration = Duration::from_secs(3);

type CmdResult = Result<Value, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn song_page(song_number: &str, slug: Option<&str>) -> String {
    match slug {
        Some(s) if !s.is_empty() => page_url(&format!("/songs/{song_number}/{s}"), &[]),
        _ => page_url(&format!("/songs/{song_number}"), &[]),
    }
}

fn chord_sheet_page(song_number: &str, slug: Option<&str>) -> String {
    match slug {
        Some(s) if !s.is_empty() => {
            page_url(&format!("/songs/{song_number}/{s}/viewchordsheet"), &[])
        }
        _ => song_page(song_number, None),
    }
}

/// Response metadata safe to display.
fn meta(res: &BridgeResponse) -> Value {
    let final_path = tauri::Url::parse(&res.final_url)
        .map(|u| bridge::redact_url(&u))
        .unwrap_or_default();
    json!({
        "status": res.status,
        "redirected": res.redirected,
        "opaqueRedirect": res.opaque_redirect,
        "finalUrl": final_path,
        "contentType": res.content_type,
        "elapsedMs": res.elapsed_ms,
        "tokenSource": res.token_source,
    })
}

fn parse_envelope(res: &BridgeResponse) -> Result<Value, String> {
    let text = res.text().ok_or("expected a text body")?;
    serde_json::from_str(text).map_err(|e| {
        format!(
            "not JSON ({e}); status {} {}; body starts: {}",
            res.status,
            res.content_type,
            truncate(text, 200)
        )
    })
}

fn keys_of(v: &Value) -> Value {
    match v.as_object() {
        Some(o) => json!(o.keys().collect::<Vec<_>>()),
        None => Value::Null,
    }
}

#[tauri::command]
pub async fn spike_ping<R: Runtime>(app: AppHandle<R>) -> CmdResult {
    let res = bridge::request(
        &app,
        BridgeRequest::get("/api/user/Ping", page_url("/", &[])),
    )
    .await
    .map_err(err)?;
    let preview = res.text().map(|t| truncate(t, 200));
    Ok(json!({ "meta": meta(&res), "bodyPreview": preview }))
}

/// Echo a spike result to the dev console so it can be read from the log.
/// Results are the redacted summaries above; no cookie or token values.
#[tauri::command]
pub fn spike_log(label: String, result: String) {
    #[cfg(debug_assertions)]
    eprintln!("[spike] {label}: {}", truncate(&result, 6000));
    #[cfg(not(debug_assertions))]
    let _ = (label, result);
}

/// Login state + antiforgery availability from the profile endpoint the
/// SongSelect frontend itself uses. Reports field names, never values.
#[tauri::command]
pub async fn spike_profile<R: Runtime>(app: AppHandle<R>) -> CmdResult {
    let res = bridge::request(
        &app,
        BridgeRequest::get("/api/user/GetProfileDetails", page_url("/", &[])),
    )
    .await
    .map_err(err)?;
    if res.opaque_redirect {
        return Ok(json!({ "meta": meta(&res), "sessionExpired": true }));
    }
    let env = parse_envelope(&res)?;
    let p = &env["payload"];
    Ok(json!({
        "meta": meta(&res),
        "isSuccess": env["isSuccess"],
        "signedIn": p["signedIn"],
        "subscriptionLevel": p["subscriptionLevel"],
        "antiForgeryTokenLength": p["antiForgeryToken"].as_str().map(str::len),
        "chordPreferences": p["chordPreferences"],
        "profileKeys": keys_of(p),
    }))
}

#[tauri::command]
pub async fn spike_diagnose<R: Runtime>(app: AppHandle<R>) -> CmdResult {
    bridge::diagnose(&app).await.map_err(err)
}

#[tauri::command]
pub async fn spike_song_details<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: Option<String>,
) -> CmdResult {
    let mut req = BridgeRequest::get(
        "/api/GetSongDetails",
        song_page(&song_number, slug.as_deref()),
    )
    .query("songNumber", song_number.clone());
    if let Some(s) = slug.as_deref().filter(|s| !s.is_empty()) {
        req = req.query("slug", s);
    }
    let res = bridge::request(&app, req).await.map_err(err)?;
    let env = parse_envelope(&res)?;
    let p = &env["payload"];
    Ok(json!({
        "meta": meta(&res),
        "isSuccess": env["isSuccess"],
        "publicStatusMessage": env["publicStatusMessage"],
        "title": p["title"],
        "slug": p["slug"],
        "ccliSongNumber": p["ccliSongNumber"],
        "defaultKey": p["defaultKey"],
        "authors": p["authors"],
        "chordsProduct": p["products"]["chords"],
        "payloadKeys": keys_of(p),
    }))
}

#[tauri::command]
pub async fn spike_search<R: Runtime>(app: AppHandle<R>, text: String) -> CmdResult {
    let referrer = page_url("/search/results", &[("search", &text), ("cat", "all")]);
    let form = vec![
        ("numPerPage".into(), "10".into()),
        ("search".into(), text.clone()),
        ("page".into(), "1".into()),
        ("expandToAllSongs".into(), "false".into()),
        ("cat".into(), "all".into()),
    ];
    let res = bridge::request(
        &app,
        BridgeRequest::post_form("/api/GetSongSearchResults", referrer, form),
    )
    .await
    .map_err(err)?;
    let env = parse_envelope(&res)?;
    let p = &env["payload"];
    let items: Vec<Value> = p["items"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|i| {
                    json!({
                        "title": i["title"],
                        "songNumber": i["songNumber"],
                        "slug": i["slug"],
                        "authors": i["authors"],
                        "chords": i["productExists"]["chords"],
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(json!({
        "meta": meta(&res),
        "isSuccess": env["isSuccess"],
        "publicStatusMessage": env["publicStatusMessage"],
        "numResults": p["numResults"],
        "payloadKeys": keys_of(p),
        "items": items,
    }))
}

#[tauri::command]
pub async fn spike_download_pdf<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: Option<String>,
    key: String,
    style: Option<String>,
    columns: Option<u8>,
) -> CmdResult {
    let req = BridgeRequest::get(
        "/api/GetSongChordsPdf",
        chord_sheet_page(&song_number, slug.as_deref()),
    )
    .query("songNumber", song_number.clone())
    .query("key", key.clone())
    .query("style", style.unwrap_or_else(|| "Standard".into()))
    .query("columns", columns.unwrap_or(2).to_string())
    .query("activityType", "downloaded")
    .query("enableFontCustomization", "1")
    .query("css", DEFAULT_CHART_CSS)
    .bytes();
    let res = bridge::request(&app, req).await.map_err(err)?;
    let Body::Bytes(bytes) = &res.body else {
        return Err("expected bytes".into());
    };
    if !bytes.starts_with(b"%PDF-") {
        let preview = String::from_utf8_lossy(&bytes[..bytes.len().min(300)]).into_owned();
        return Ok(
            json!({ "meta": meta(&res), "isPdf": false, "size": bytes.len(), "bodyPreview": preview }),
        );
    }
    let dir = app.path().download_dir().map_err(err)?.join("ccli-spike");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let safe_key: String = key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let path = dir.join(format!("{song_number}-{safe_key}.pdf"));
    std::fs::write(&path, bytes).map_err(err)?;
    Ok(json!({
        "meta": meta(&res),
        "isPdf": true,
        "size": bytes.len(),
        "path": path.display().to_string(),
    }))
}

/// Try each key string against GetSongChordsHTML to learn which ones SongSelect accepts.
#[tauri::command]
pub async fn spike_probe_keys<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: Option<String>,
    keys: Vec<String>,
) -> CmdResult {
    let mut results = Vec::new();
    for (i, key) in keys.iter().take(24).enumerate() {
        if i > 0 {
            tokio::time::sleep(PROBE_GAP).await;
        }
        let req = BridgeRequest::get(
            "/api/GetSongChordsHTML",
            chord_sheet_page(&song_number, slug.as_deref()),
        )
        .query("songNumber", song_number.clone())
        .query("key", key.clone())
        .query("style", "Standard")
        .query("columns", "2")
        .query("enableFontCustomization", "1");
        let outcome = match bridge::request(&app, req).await {
            Ok(res) => match parse_envelope(&res) {
                Ok(env) => {
                    let html = env["payload"].as_str().unwrap_or_default();
                    json!({
                        "key": key,
                        "status": res.status,
                        "isSuccess": env["isSuccess"],
                        "message": env["publicStatusMessage"],
                        "htmlLength": html.len(),
                        "keyMentions": key_mentions(html),
                    })
                }
                Err(e) => json!({ "key": key, "status": res.status, "error": e }),
            },
            Err(e) => {
                let stop = matches!(
                    e,
                    bridge::BridgeError::NoSession | bridge::BridgeError::NotOnSongSelect(_)
                );
                results.push(json!({ "key": key, "error": e.to_string() }));
                if stop {
                    break;
                }
                continue;
            }
        };
        results.push(outcome);
    }
    Ok(json!({ "results": results }))
}

/// Pull `Key - X` style mentions out of rendered chart HTML.
fn key_mentions(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(pos) = rest.find("Key") {
        let snippet: String = rest[pos..].chars().take(40).collect();
        let cleaned = strip_tags(&snippet);
        if !out.contains(&cleaned) {
            out.push(cleaned);
        }
        if out.len() >= 5 {
            break;
        }
        rest = &rest[pos + 3..];
    }
    out
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Fetch the page's same-origin script bundles and report snippets around the
/// given patterns, to discover option vocabularies (chart styles, keys, token).
#[tauri::command]
pub async fn spike_scan_bundles<R: Runtime>(app: AppHandle<R>, patterns: Vec<String>) -> CmdResult {
    let diag = bridge::diagnose(&app).await.map_err(err)?;
    let srcs: Vec<String> = diag["scriptSrcs"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let mut scanned = Vec::new();
    let mut skipped = Vec::new();
    for (i, src) in srcs.iter().take(20).enumerate() {
        let Ok(url) = tauri::Url::parse(src) else {
            continue;
        };
        if url.origin().ascii_serialization() != bridge::SONGSELECT_ORIGIN {
            skipped.push(bridge::redact_url(&url));
            continue;
        }
        if i > 0 {
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
        let path = match url.query() {
            Some(q) => format!("{}?{q}", url.path()),
            None => url.path().to_owned(),
        };
        let res = bridge::request(&app, BridgeRequest::get(path, page_url("/", &[])))
            .await
            .map_err(err)?;
        let text = res.text().unwrap_or_default();
        let mut hits = Vec::new();
        for pat in &patterns {
            for (pos, _) in text.match_indices(pat.as_str()).take(8) {
                let start = text.floor_char_boundary(pos.saturating_sub(100));
                let end = text.ceil_char_boundary((pos + pat.len() + 140).min(text.len()));
                hits.push(json!({ "pattern": pat, "snippet": &text[start..end] }));
            }
        }
        scanned.push(json!({
            "script": bridge::redact_url(&url),
            "size": text.len(),
            "hits": hits,
        }));
    }
    Ok(json!({ "scanned": scanned, "skippedCrossOrigin": skipped }))
}

/// Dev-only: run Ping + Diagnose once the session page has loaded and print the
/// results to stderr. Enabled with `CCLI_SPIKE_SELFTEST=1`.
#[cfg(debug_assertions)]
pub fn self_test<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(10)).await;
        let ping = spike_ping(app.clone()).await;
        eprintln!("[selftest] ping: {ping:?}");
        let profile = spike_profile(app.clone()).await;
        eprintln!("[selftest] profile: {profile:?}");
        let diag = spike_diagnose(app.clone()).await;
        eprintln!("[selftest] diagnose: {diag:?}");
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_tags_and_whitespace() {
        assert_eq!(strip_tags("Key <b>-</b>\n  D</span>"), "Key - D");
    }

    #[test]
    fn chord_sheet_referrer_uses_slug() {
        assert_eq!(
            chord_sheet_page("7188354", Some("no-one")),
            "https://songselect.ccli.com/songs/7188354/no-one/viewchordsheet"
        );
        assert_eq!(
            chord_sheet_page("7188354", None),
            "https://songselect.ccli.com/songs/7188354"
        );
    }
}
