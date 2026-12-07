mod api;
mod batch;
mod bridge;
mod commands;
mod keys;
mod naming;
mod session;
mod spike;
mod throttle;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(bridge::Bridge::default())
        .manage(throttle::Throttle::default())
        .manage(commands::ActiveBatch::default())
        .setup(|app| {
            session::create(app.handle())?;
            #[cfg(debug_assertions)]
            if std::env::var_os("CCLI_SPIKE_SELFTEST").is_some() {
                spike::self_test(app.handle().clone());
            }
            #[cfg(debug_assertions)]
            if std::env::var_os("CCLI_DEV_SAMPLE").is_some() {
                commands::dev_sample_selftest(app.handle().clone());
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
            commands::session_state,
            commands::search_songs,
            commands::get_song,
            commands::resolve_song_number,
            commands::default_service_date,
            commands::preview_plan,
            commands::download_setlist,
            commands::cancel_download,
            commands::dev_download_sample,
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
