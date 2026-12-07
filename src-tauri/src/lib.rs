mod api;
mod batch;
mod bridge;
mod commands;
mod db;
mod keys;
mod naming;
mod session;
mod throttle;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(bridge::Bridge::default())
        .manage(throttle::Throttle::default())
        .manage(commands::ActiveBatch::default())
        .manage(commands::LastOutput::default())
        .setup(|app| {
            db::setup(app.handle())?;
            session::create(app.handle())?;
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
            session::session_login,
            session::session_logout,
            commands::session_state,
            commands::search_songs,
            commands::get_song,
            commands::get_chord_chart,
            commands::resolve_song_number,
            commands::default_service_date,
            commands::preview_plan,
            commands::download_setlist,
            commands::cancel_download,
            commands::open_output_folder,
            commands::open_song_link,
            commands::dev_download_sample,
            commands::save_setlist,
            commands::load_setlist,
            db::get_settings,
            db::set_setting,
            db::list_setlists,
            db::delete_setlist,
            db::get_logs,
            db::clear_logs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
