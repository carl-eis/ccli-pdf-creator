mod bridge;
mod session;
mod spike;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(bridge::Bridge::default())
        .setup(|app| {
            session::create(app.handle())?;
            #[cfg(debug_assertions)]
            if std::env::var_os("CCLI_SPIKE_SELFTEST").is_some() {
                spike::self_test(app.handle().clone());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Hide the session window instead of destroying it so the bridge
            // keeps a live SongSelect page; quit when the main window closes.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                match window.label() {
                    bridge::SESSION_LABEL => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "main" => window.app_handle().exit(0),
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bridge::bridge_reply,
            session::session_show,
            session::session_hide,
            session::session_status,
            spike::spike_ping,
            spike::spike_log,
            spike::spike_profile,
            spike::spike_diagnose,
            spike::spike_song_details,
            spike::spike_search,
            spike::spike_download_pdf,
            spike::spike_probe_keys,
            spike::spike_scan_bundles,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
