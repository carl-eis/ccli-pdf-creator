// Declaring the app's commands generates `allow-<command>` permissions and
// makes every command subject to the capability ACL, so the remote SongSelect
// origin can only reach what `capabilities/songselect-bridge.json` grants.
const COMMANDS: &[&str] = &[
    "bridge_reply",
    "session_show",
    "session_hide",
    "session_status",
    "session_login",
    "session_logout",
    "session_state",
    "search_songs",
    "get_song",
    "get_chord_chart",
    "resolve_song_number",
    "default_service_date",
    "preview_plan",
    "download_setlist",
    "cancel_download",
    "open_output_folder",
    "open_song_link",
    "dev_download_sample",
    "save_setlist",
    "load_setlist",
    "get_settings",
    "set_setting",
    "list_setlists",
    "delete_setlist",
    "get_logs",
    "clear_logs",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
