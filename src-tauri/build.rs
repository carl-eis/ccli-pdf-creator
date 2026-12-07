// Declaring the app's commands generates `allow-<command>` permissions and
// makes every command subject to the capability ACL, so the remote SongSelect
// origin can only reach what `capabilities/songselect-bridge.json` grants.
const COMMANDS: &[&str] = &[
    "bridge_reply",
    "session_show",
    "session_hide",
    "session_status",
    "session_state",
    "search_songs",
    "get_song",
    "resolve_song_number",
    "default_service_date",
    "preview_plan",
    "download_setlist",
    "cancel_download",
    "dev_download_sample",
    "spike_ping",
    "spike_log",
    "spike_profile",
    "spike_diagnose",
    "spike_song_details",
    "spike_search",
    "spike_download_pdf",
    "spike_probe_keys",
    "spike_scan_bundles",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
