//! The SongSelect session window: a real webview on songselect.ccli.com.
//!
//! The user signs in here on SongSelect's own pages. The webview uses the
//! default persistent profile, so the login survives app restarts. The window
//! is hidden rather than closed so the bridge keeps a live page to run in.

use serde::Serialize;
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::api::ApiError;
use crate::api::client::{BridgeClient, SongSelect};
use crate::bridge::{BRIDGE_JS, Bridge, SESSION_LABEL, SONGSELECT_ORIGIN, redact_url};

/// Event sent to the main window whenever a session page loads.
pub const PAGE_EVENT: &str = "session-page";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PageEvent {
    finished: bool,
    on_songselect: bool,
}

fn is_songselect(url: &Url) -> bool {
    url.origin().ascii_serialization() == SONGSELECT_ORIGIN
}

pub fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let start = Url::parse(SONGSELECT_ORIGIN).expect("static URL");
    WebviewWindowBuilder::new(app, SESSION_LABEL, WebviewUrl::External(start))
        .title("SongSelect — CCLI Downloader")
        .inner_size(1100.0, 800.0)
        .visible(false)
        .initialization_script(BRIDGE_JS)
        .on_navigation(|url| {
            // Log origin + path only: login redirects carry tokens in the query.
            #[cfg(debug_assertions)]
            eprintln!("[session] navigate {}", redact_url(url));
            url.scheme() == "https"
        })
        .on_page_load(|window, payload| {
            let finished = matches!(payload.event(), PageLoadEvent::Finished);
            let on_songselect = is_songselect(payload.url());
            window
                .state::<Bridge>()
                .set_ready(finished && on_songselect);
            let _ = window.emit_to(
                "main",
                PAGE_EVENT,
                PageEvent {
                    finished,
                    on_songselect,
                },
            );
        })
        .build()
}

fn window<R: Runtime>(app: &AppHandle<R>) -> Result<WebviewWindow<R>, String> {
    match app.get_webview_window(SESSION_LABEL) {
        Some(w) => Ok(w),
        None => create(app).map_err(|e| e.to_string()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatus {
    open: bool,
    visible: bool,
    /// Origin + path only.
    location: Option<String>,
    on_songselect: bool,
}

#[tauri::command]
pub fn session_show<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let w = window(&app)?;
    w.show().map_err(|e| e.to_string())?;
    w.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_hide<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(SESSION_LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn session_status<R: Runtime>(app: AppHandle<R>) -> SessionStatus {
    let Some(w) = app.get_webview_window(SESSION_LABEL) else {
        return SessionStatus {
            open: false,
            visible: false,
            location: None,
            on_songselect: false,
        };
    };
    let url = w.url().ok();
    SessionStatus {
        open: true,
        visible: w.is_visible().unwrap_or(false),
        on_songselect: url.as_ref().is_some_and(is_songselect),
        location: url.as_ref().map(redact_url),
    }
}

/// Resolve a sign-in/out URL from the profile. Only HTTPS CCLI hosts.
fn ccli_url(raw: Option<&str>) -> Option<Url> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    let base = Url::parse(SONGSELECT_ORIGIN).ok()?;
    let url = base.join(raw).ok()?;
    let host = url.host_str()?;
    let ccli = host == "ccli.com" || host.ends_with(".ccli.com");
    (url.scheme() == "https" && ccli).then_some(url)
}

/// Show the session window, on SongSelect's sign-in page when signed out.
#[tauri::command]
pub async fn session_login<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let w = window(&app)?;
    w.show().map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    let on_songselect = w.url().is_ok_and(|u| is_songselect(&u));
    if on_songselect {
        // Best effort: if the profile call fails the user can still click
        // "Sign in" on the page itself.
        if let Ok(p) = BridgeClient::new(app.clone()).profile().await
            && !p.signed_in
            && let Some(url) = ccli_url(p.sign_in_url.as_deref())
        {
            w.navigate(url).map_err(|e| e.to_string())?;
        }
    } else {
        // Stuck somewhere else (e.g. a half-finished login): start over.
        w.navigate(Url::parse(SONGSELECT_ORIGIN).expect("static URL"))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Sign out through SongSelect's own sign-out URL, in the hidden window.
#[tauri::command]
pub async fn session_logout<R: Runtime>(app: AppHandle<R>) -> Result<(), ApiError> {
    let p = BridgeClient::new(app.clone()).profile().await?;
    let Some(url) = ccli_url(p.sign_out_url.as_deref()) else {
        return Err(ApiError::Unexpected(
            "SongSelect did not provide a sign-out link".into(),
        ));
    };
    let w = window(&app).map_err(ApiError::Unexpected)?;
    w.navigate(url)
        .map_err(|e| ApiError::Unexpected(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_ccli_urls_are_followed() {
        assert_eq!(
            ccli_url(Some("/account/signout")).unwrap().as_str(),
            "https://songselect.ccli.com/account/signout"
        );
        assert!(ccli_url(Some("https://profile.ccli.com/Account/SignIn?x=1")).is_some());
        assert!(ccli_url(Some("https://evil.example/ccli.com")).is_none());
        assert!(ccli_url(Some("https://notccli.com/")).is_none());
        assert!(ccli_url(Some("http://profile.ccli.com/")).is_none());
        assert!(ccli_url(Some("javascript:alert(1)")).is_none());
        assert!(ccli_url(Some("  ")).is_none());
        assert!(ccli_url(None).is_none());
    }
}
