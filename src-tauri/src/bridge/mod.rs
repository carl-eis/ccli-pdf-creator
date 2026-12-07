//! Bridge between Rust and the SongSelect session webview.
//!
//! Rust never talks HTTP to SongSelect itself. Instead it evaluates a call to
//! the injected `window.__ccliBridge` helper (see `bridge.js`) inside the
//! logged-in session webview. The helper runs `fetch()` with the browser's own
//! cookies, headers and Cloudflare state, then posts the result back through
//! the `bridge_reply` IPC command. Replies are correlated by a random nonce.

mod pending;

use std::collections::BTreeMap;
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State, Webview};

pub use pending::Pending;

/// Label of the session webview window.
pub const SESSION_LABEL: &str = "session";
/// The only origin the bridge will run requests on.
pub const SONGSELECT_ORIGIN: &str = "https://songselect.ccli.com";
/// The helper injected into every SongSelect page load.
pub const BRIDGE_JS: &str = include_str!("bridge.js");

/// Upper bound for a reply body (base64 of a ~30 MB PDF).
const MAX_BODY_CHARS: usize = 40 * 1024 * 1024;
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(45);
/// How long a request waits for the session page to finish loading.
const READY_WAIT: Duration = Duration::from_secs(20);

/// Shared bridge state, managed by Tauri.
pub struct Bridge {
    pending: Pending<BridgeReply>,
    /// Single-flight: at most one SongSelect request at a time.
    inflight: tokio::sync::Mutex<()>,
    /// True while a SongSelect page has finished loading in the session
    /// window (so the injected helper exists).
    ready: tokio::sync::watch::Sender<bool>,
}

impl Default for Bridge {
    fn default() -> Self {
        Self {
            pending: Pending::default(),
            inflight: tokio::sync::Mutex::new(()),
            ready: tokio::sync::watch::channel(false).0,
        }
    }
}

impl Bridge {
    pub fn set_ready(&self, ready: bool) {
        self.ready.send_replace(ready);
    }

    /// Wait (bounded) until a SongSelect page has loaded. Callers go on to
    /// the origin check either way, which reports a signed-out session.
    async fn wait_ready(&self) {
        let mut rx = self.ready.subscribe();
        let _ = tokio::time::timeout(READY_WAIT, rx.wait_for(|r| *r)).await;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Method {
    #[serde(rename = "GET")]
    Get,
    #[serde(rename = "POST")]
    Post,
}

/// A request for the helper to run with `fetch()`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeRequest {
    id: String,
    pub method: Method,
    /// Same-origin path, e.g. `/api/GetSongDetails`.
    pub path: String,
    pub query: BTreeMap<String, String>,
    /// Multipart form fields (POST only), in order.
    pub form: Option<Vec<(String, String)>>,
    /// Same-origin page URL sent as the `referer`.
    pub referrer: String,
    /// Send the ASP.NET antiforgery token header.
    pub antiforgery: bool,
    /// Return the body as bytes (base64 over IPC) instead of text.
    pub want_bytes: bool,
}

impl BridgeRequest {
    pub fn get(path: impl Into<String>, referrer: impl Into<String>) -> Self {
        Self {
            id: String::new(),
            method: Method::Get,
            path: path.into(),
            query: BTreeMap::new(),
            form: None,
            referrer: referrer.into(),
            antiforgery: false,
            want_bytes: false,
        }
    }

    pub fn post_form(
        path: impl Into<String>,
        referrer: impl Into<String>,
        form: Vec<(String, String)>,
    ) -> Self {
        Self {
            method: Method::Post,
            form: Some(form),
            antiforgery: true,
            ..Self::get(path, referrer)
        }
    }

    pub fn query(mut self, key: &str, value: impl Into<String>) -> Self {
        self.query.insert(key.to_owned(), value.into());
        self
    }

    pub fn bytes(mut self) -> Self {
        self.want_bytes = true;
        self
    }
}

/// What the helper posts back. Everything here is untrusted page input.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeReply {
    pub id: String,
    pub status: Option<u16>,
    pub redirected: Option<bool>,
    /// `fetch` with `redirect: "manual"` hit a redirect: the session expired.
    pub opaque_redirect: Option<bool>,
    pub final_url: Option<String>,
    pub content_type: Option<String>,
    pub body_is_base64: Option<bool>,
    pub body: Option<String>,
    pub token_source: Option<String>,
    pub elapsed_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    Text(String),
    Bytes(Vec<u8>),
}

#[derive(Debug, Clone)]
// Diagnostic fields are only read by the dev request log.
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub struct BridgeResponse {
    pub status: u16,
    pub redirected: bool,
    pub opaque_redirect: bool,
    pub final_url: String,
    pub content_type: String,
    pub body: Body,
    pub token_source: Option<String>,
    pub elapsed_ms: Option<u64>,
}

impl BridgeResponse {
    #[cfg(test)]
    pub fn text(&self) -> Option<&str> {
        match &self.body {
            Body::Text(t) => Some(t),
            Body::Bytes(_) => None,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum BridgeError {
    #[error("the SongSelect session window is not open")]
    NoSession,
    #[error("the session window is not on SongSelect (currently at {0}); log in first")]
    NotOnSongSelect(String),
    #[error("could not run script in the session window: {0}")]
    Eval(String),
    #[error("timed out waiting for SongSelect")]
    Timeout,
    #[error("request was cancelled")]
    Cancelled,
    #[error("the page reported an error: {0}")]
    Page(String),
    #[error("invalid reply from the page: {0}")]
    InvalidReply(String),
}

impl Serialize for BridgeError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

impl BridgeReply {
    /// Validate an untrusted reply and turn it into a response.
    pub fn into_response(self, want_bytes: bool) -> Result<BridgeResponse, BridgeError> {
        if let Some(err) = self.error {
            return Err(BridgeError::Page(truncate(&err, 300)));
        }
        let status = self
            .status
            .ok_or_else(|| BridgeError::InvalidReply("missing status".into()))?;
        let raw = self.body.unwrap_or_default();
        if raw.len() > MAX_BODY_CHARS {
            return Err(BridgeError::InvalidReply("body too large".into()));
        }
        let is_b64 = self.body_is_base64.unwrap_or(false);
        if is_b64 != want_bytes {
            return Err(BridgeError::InvalidReply("unexpected body encoding".into()));
        }
        let body = if is_b64 {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(raw.as_bytes())
                .map_err(|e| BridgeError::InvalidReply(format!("bad base64: {e}")))?;
            Body::Bytes(bytes)
        } else {
            Body::Text(raw)
        };
        Ok(BridgeResponse {
            status,
            redirected: self.redirected.unwrap_or(false),
            opaque_redirect: self.opaque_redirect.unwrap_or(false),
            final_url: self.final_url.unwrap_or_default(),
            content_type: self.content_type.unwrap_or_default(),
            body,
            token_source: self.token_source,
            elapsed_ms: self.elapsed_ms,
        })
    }
}

pub fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_owned()
    } else {
        let mut t: String = s.chars().take(max_chars).collect();
        t.push('…');
        t
    }
}

/// Build an absolute SongSelect page URL (used for referrers).
pub fn page_url(path: &str, query: &[(&str, &str)]) -> String {
    let mut url = tauri::Url::parse(SONGSELECT_ORIGIN)
        .and_then(|u| u.join(path))
        .expect("static origin and path are valid");
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    url.to_string()
}

/// Strip query and fragment so URLs can be shown without leaking tokens.
pub fn redact_url(url: &tauri::Url) -> String {
    format!("{}{}", url.origin().ascii_serialization(), url.path())
}

fn session_webview<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::WebviewWindow<R>, BridgeError> {
    let webview = app
        .get_webview_window(SESSION_LABEL)
        .ok_or(BridgeError::NoSession)?;
    let url = webview
        .url()
        .map_err(|e| BridgeError::Eval(e.to_string()))?;
    if url.origin().ascii_serialization() != SONGSELECT_ORIGIN {
        return Err(BridgeError::NotOnSongSelect(redact_url(&url)));
    }
    Ok(webview)
}

/// Call `window.__ccliBridge.<op>(payload)` and wait for the correlated reply.
async fn call<R: Runtime>(
    app: &AppHandle<R>,
    op: &str,
    mut payload: serde_json::Value,
    want_bytes: bool,
    timeout: Duration,
) -> Result<BridgeResponse, BridgeError> {
    let bridge = app.state::<Bridge>();
    let _guard = bridge.inflight.lock().await;
    bridge.wait_ready().await;
    let webview = session_webview(app)?;

    let (id, rx) = bridge.pending.register();
    payload["id"] = serde_json::Value::String(id.clone());
    let js = format!(
        "window.__ccliBridge ? window.__ccliBridge.{op}({payload}) : console.error('[ccli-bridge] helper not loaded')"
    );
    if let Err(e) = webview.eval(&js) {
        bridge.pending.cancel(&id);
        return Err(BridgeError::Eval(e.to_string()));
    }
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(reply)) => reply.into_response(want_bytes),
        Ok(Err(_)) => Err(BridgeError::Cancelled),
        Err(_) => {
            bridge.pending.cancel(&id);
            Err(BridgeError::Timeout)
        }
    }
}

/// Run one request through the session webview.
pub async fn request<R: Runtime>(
    app: &AppHandle<R>,
    req: BridgeRequest,
) -> Result<BridgeResponse, BridgeError> {
    let want_bytes = req.want_bytes;
    let payload = serde_json::to_value(&req).map_err(|e| BridgeError::Eval(e.to_string()))?;
    let result = call(app, "run", payload, want_bytes, DEFAULT_TIMEOUT).await;
    #[cfg(debug_assertions)]
    log_result(&req, &result);
    activity_log(app, &req, &result);
    result
}

/// One line in the app's activity log per request: method, path, status
/// and timing. Never query strings, bodies, cookies or token values.
fn activity_log<R: Runtime>(
    app: &AppHandle<R>,
    req: &BridgeRequest,
    result: &Result<BridgeResponse, BridgeError>,
) {
    use crate::db::{Level, log};
    let method = match req.method {
        Method::Get => "GET",
        Method::Post => "POST",
    };
    let what = format!("{method} {}", req.path);
    match result {
        Ok(r) => {
            let level = if (200..400).contains(&r.status) {
                Level::Info
            } else {
                Level::Warn
            };
            let ms = r
                .elapsed_ms
                .map(|ms| format!(" ({ms} ms)"))
                .unwrap_or_default();
            log(
                app,
                level,
                "songselect",
                &format!("{what} → {}{ms}", r.status),
            );
        }
        Err(e) => log(
            app,
            Level::Error,
            "songselect",
            &format!("{what} failed: {e}"),
        ),
    }
}

/// Dev log line per request: method, path, status and timing. Never query
/// strings, bodies, cookies or token values.
#[cfg(debug_assertions)]
fn log_result(req: &BridgeRequest, result: &Result<BridgeResponse, BridgeError>) {
    match result {
        Ok(r) => {
            let final_path = tauri::Url::parse(&r.final_url)
                .map(|u| redact_url(&u))
                .unwrap_or_default();
            eprintln!(
                "[bridge] {:?} {} -> {}{} {} ({} ms, redirected: {}, token: {}) {}",
                req.method,
                req.path,
                r.status,
                if r.opaque_redirect {
                    " opaque-redirect"
                } else {
                    ""
                },
                r.content_type,
                r.elapsed_ms.unwrap_or_default(),
                r.redirected,
                r.token_source.as_deref().unwrap_or("-"),
                final_path,
            );
        }
        Err(e) => eprintln!("[bridge] {:?} {} failed: {e}", req.method, req.path),
    }
}

/// The one IPC command the SongSelect origin may call.
#[tauri::command]
pub fn bridge_reply(
    webview: Webview,
    state: State<'_, Bridge>,
    reply: BridgeReply,
) -> Result<(), String> {
    if webview.label() != SESSION_LABEL {
        return Err("bridge_reply is only accepted from the session webview".into());
    }
    if reply
        .body
        .as_ref()
        .is_some_and(|b| b.len() > MAX_BODY_CHARS)
    {
        return Err("reply too large".into());
    }
    state
        .pending
        .resolve(&reply.id.clone(), reply)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply() -> BridgeReply {
        BridgeReply {
            id: "x".into(),
            status: Some(200),
            redirected: Some(false),
            opaque_redirect: None,
            final_url: Some("https://songselect.ccli.com/api/user/Ping".into()),
            content_type: Some("application/json".into()),
            body_is_base64: Some(false),
            body: Some("\"Ping\"".into()),
            token_source: None,
            elapsed_ms: Some(12),
            error: None,
        }
    }

    #[test]
    fn text_reply_converts() {
        let res = reply().into_response(false).unwrap();
        assert_eq!(res.status, 200);
        assert_eq!(res.text(), Some("\"Ping\""));
    }

    #[test]
    fn base64_reply_decodes() {
        let mut r = reply();
        r.body_is_base64 = Some(true);
        r.body = Some(base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.7"));
        let res = r.into_response(true).unwrap();
        assert_eq!(res.body, Body::Bytes(b"%PDF-1.7".to_vec()));
    }

    #[test]
    fn encoding_mismatch_is_rejected() {
        assert!(matches!(
            reply().into_response(true),
            Err(BridgeError::InvalidReply(_))
        ));
    }

    #[test]
    fn page_error_is_surfaced() {
        let mut r = reply();
        r.error = Some("Failed to fetch".into());
        assert!(matches!(r.into_response(false), Err(BridgeError::Page(_))));
    }

    #[test]
    fn missing_status_is_rejected() {
        let mut r = reply();
        r.status = None;
        assert!(r.into_response(false).is_err());
    }

    #[test]
    fn page_url_encodes_query() {
        assert_eq!(
            page_url(
                "/search/results",
                &[("search", "Way Maker"), ("cat", "all")]
            ),
            "https://songselect.ccli.com/search/results?search=Way+Maker&cat=all"
        );
    }

    #[test]
    fn redact_url_drops_query() {
        let u =
            tauri::Url::parse("https://profile.ccli.com/account/signin?returnUrl=secret").unwrap();
        assert_eq!(redact_url(&u), "https://profile.ccli.com/account/signin");
    }

    #[test]
    fn request_serializes_for_helper() {
        let req = BridgeRequest::post_form(
            "/api/GetSongSearchResults",
            "https://songselect.ccli.com/search/results",
            vec![("search".into(), "x".into())],
        )
        .query("a", "b");
        let v = serde_json::to_value(&req).unwrap();
        assert_eq!(v["method"], "POST");
        assert_eq!(v["antiforgery"], true);
        assert_eq!(v["wantBytes"], false);
        assert_eq!(v["form"][0][0], "search");
        assert_eq!(v["query"]["a"], "b");
    }
}
