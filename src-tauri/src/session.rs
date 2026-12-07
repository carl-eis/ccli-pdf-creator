//! The SongSelect session window: a real webview on songselect.ccli.com.
//!
//! The user signs in here on SongSelect's own pages. The webview uses the
//! default persistent profile, so the login survives app restarts. The window
//! is hidden rather than closed so the bridge keeps a live page to run in.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::bridge::{BRIDGE_JS, SESSION_LABEL, SONGSELECT_ORIGIN, redact_url};

pub fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let start = tauri::Url::parse(SONGSELECT_ORIGIN).expect("static URL");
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
        on_songselect: url
            .as_ref()
            .is_some_and(|u| u.origin().ascii_serialization() == SONGSELECT_ORIGIN),
        location: url.as_ref().map(redact_url),
    }
}
