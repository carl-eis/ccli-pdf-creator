//! Commands the main window calls. Thin wrappers over `api`, `batch` and
//! `naming`; every SongSelect request goes through the throttled bridge.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};

use crate::api::ApiError;
use crate::api::chart::ChartOptions;
use crate::api::client::{self, BridgeClient, SongSelect};
use crate::api::{SearchPage, SongDetails};
use crate::batch::{self, OutputSpec, ProgressEvent, SetlistRow, Summary};
use crate::keys;
use crate::naming;
use crate::throttle::CancelToken;

/// The batch currently running, if any (only one at a time).
#[derive(Default)]
pub struct ActiveBatch(Mutex<Option<CancelToken>>);

/// The folder the most recent batch wrote to. "Open folder" only ever opens
/// this, so the UI can't ask the OS to open arbitrary paths.
#[derive(Default)]
pub struct LastOutput(Mutex<Option<PathBuf>>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub signed_in: bool,
    pub subscription_level: Option<String>,
    pub person_name: Option<String>,
    pub org_name: Option<String>,
}

#[tauri::command]
pub async fn session_state<R: Runtime>(app: AppHandle<R>) -> Result<SessionInfo, ApiError> {
    let p = BridgeClient::new(app).profile().await?;
    Ok(SessionInfo {
        signed_in: p.signed_in,
        person_name: p.person_name(),
        org_name: p.org_name(),
        subscription_level: p.subscription_level,
    })
}

#[tauri::command]
pub async fn search_songs<R: Runtime>(
    app: AppHandle<R>,
    query: String,
    page: Option<u32>,
) -> Result<SearchPage, ApiError> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(SearchPage::default());
    }
    BridgeClient::new(app)
        .search(query, page.unwrap_or(1))
        .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongView {
    pub title: String,
    pub slug: String,
    pub song_number: String,
    pub authors: Vec<String>,
    pub default_key: &'static str,
    pub key_options: &'static [&'static str],
    /// Set when chord charts can't be downloaded for this song.
    pub chords_problem: Option<ApiError>,
    /// The song's sections in order, so the user can check it's the right
    /// song. Empty when SongSelect doesn't send lyrics.
    pub lyrics: Vec<LyricSection>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricSection {
    pub label: String,
    pub lines: Vec<String>,
}

impl SongView {
    fn new(d: SongDetails, song_number: &str, slug: &str) -> Self {
        let default_key = keys::default_key(&d.default_key);
        let lyrics = d
            .lyrics
            .iter()
            .map(|p| LyricSection {
                label: p.part_label.trim().to_owned(),
                lines: p.lines(),
            })
            .filter(|s| !s.lines.is_empty())
            .collect();
        Self {
            lyrics,
            chords_problem: d.chords_problem(),
            title: d.title,
            slug: if d.slug.is_empty() {
                slug.into()
            } else {
                d.slug
            },
            song_number: if d.ccli_song_number.is_empty() {
                song_number.into()
            } else {
                d.ccli_song_number
            },
            authors: d.authors.into_iter().map(|a| a.label).collect(),
            default_key,
            key_options: keys::keys_for(Some(default_key)),
        }
    }
}

#[tauri::command]
pub async fn get_song<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: String,
) -> Result<SongView, ApiError> {
    let d = BridgeClient::new(app)
        .song_details(&song_number, &slug)
        .await?;
    Ok(SongView::new(d, &song_number, &slug))
}

/// The song's chord chart as SongSelect's HTML, for the lyrics pane's
/// "Show chords". One throttled request; the UI caches the result.
#[tauri::command]
pub async fn get_chord_chart<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: String,
    key: String,
) -> Result<String, ApiError> {
    BridgeClient::new(app)
        .chords_html(&song_number, &slug, &key)
        .await
}

/// Resolve a CCLI number: search for it (for the slug), then get details.
#[tauri::command]
pub async fn resolve_song_number<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
) -> Result<SongView, ApiError> {
    let c = BridgeClient::new(app);
    let item = client::resolve_number(&c, &song_number).await?;
    let d = c.song_details(&item.song_number, &item.slug).await?;
    Ok(SongView::new(d, &item.song_number, &item.slug))
}

#[tauri::command]
pub fn default_service_date() -> String {
    naming::next_sunday(chrono::Local::now().date_naive())
        .format("%Y-%m-%d")
        .to_string()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedFile {
    /// Position in the preview list.
    pub index: usize,
    pub row: usize,
    pub key: Option<String>,
    /// The file name, or `NN - <Title>` when `pending` is set.
    pub file_name: String,
    pub exists: bool,
    pub pending: Option<batch::Pending>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanPreview {
    pub dir: String,
    pub files: Vec<PlannedFile>,
}

/// File names for the setlist as it stands. Rows that are not ready show as
/// placeholders, so this only fails on a missing folder, a bad date or a key
/// SongSelect does not offer.
#[tauri::command]
pub fn preview_plan(
    rows: Vec<SetlistRow>,
    output: OutputSpec,
) -> Result<PlanPreview, batch::PlanError> {
    let (dir, entries) = batch::preview(&rows, &output)?;
    Ok(PlanPreview {
        files: entries
            .into_iter()
            .enumerate()
            .map(|(index, e)| PlannedFile {
                index,
                row: e.row,
                key: e.key,
                exists: e.pending.is_none() && naming::already_downloaded(&dir.join(&e.name)),
                file_name: e.name,
                pending: e.pending,
            })
            .collect(),
        dir: dir.display().to_string(),
    })
}

#[tauri::command]
pub async fn download_setlist<R: Runtime>(
    app: AppHandle<R>,
    active: State<'_, ActiveBatch>,
    last: State<'_, LastOutput>,
    rows: Vec<SetlistRow>,
    output: OutputSpec,
    defaults: ChartOptions,
    on_event: Channel<ProgressEvent>,
) -> Result<Summary, String> {
    let plan = batch::build_plan(&rows, &output, &defaults).map_err(|e| e.to_string())?;
    let token = {
        let mut slot = active.0.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_some() {
            return Err("a download is already running".into());
        }
        let t = CancelToken::default();
        *slot = Some(t.clone());
        t
    };
    *last.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(plan.dir.clone());
    let client = BridgeClient::for_batch(app, token.clone());
    let summary = batch::run(&client, &plan, &token, |e| {
        let _ = on_event.send(e);
    })
    .await;
    *active.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    Ok(summary)
}

#[tauri::command]
pub fn cancel_download(active: State<'_, ActiveBatch>) {
    if let Some(t) = active.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        t.cancel();
    }
}

/// Open the last batch's folder in the system file browser.
#[tauri::command]
pub fn open_output_folder<R: Runtime>(
    app: AppHandle<R>,
    last: State<'_, LastOutput>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = last
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or("nothing has been downloaded yet")?;
    if !dir.is_dir() {
        return Err("the folder does not exist (nothing was written to it)".into());
    }
    app.opener()
        .open_path(dir.display().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Dev-only sample: a hard-coded 3-song setlist into `Downloads/ccli-dev`.
fn dev_sample<R: Runtime>(app: &AppHandle<R>) -> Result<(Vec<SetlistRow>, OutputSpec), String> {
    use tauri::Manager;
    let base = app
        .path()
        .download_dir()
        .map_err(|e| e.to_string())?
        .join("ccli-dev");
    let row = |n: &str, slug: &str, title: &str, keys: &[&str]| SetlistRow {
        song_number: n.into(),
        slug: slug.into(),
        title: title.into(),
        keys: keys.iter().map(|k| (*k).to_owned()).collect(),
        default_key: String::new(),
        options: None,
    };
    let rows = vec![
        row("7188354", "no-one", "No One", &["D"]),
        row(
            "6333821",
            "this-is-amazing-grace",
            "This Is Amazing Grace",
            &["G", "A"],
        ),
        row("22025", "amazing-grace", "Amazing Grace", &["G"]),
    ];
    let output = OutputSpec {
        base_dir: base.display().to_string(),
        date: default_service_date(),
        setlist_name: Some("Dev sample".into()),
        include_ccli_number: true,
    };
    Ok((rows, output))
}

/// Dev-only: download the sample setlist with progress events.
#[tauri::command]
pub async fn dev_download_sample<R: Runtime>(
    app: AppHandle<R>,
    active: State<'_, ActiveBatch>,
    last: State<'_, LastOutput>,
    on_event: Channel<ProgressEvent>,
) -> Result<Summary, String> {
    if !cfg!(debug_assertions) {
        return Err("only available in development builds".into());
    }
    let (rows, output) = dev_sample(&app)?;
    download_setlist(
        app,
        active,
        last,
        rows,
        output,
        ChartOptions::default(),
        on_event,
    )
    .await
}

/// Dev-only: with `CCLI_DEV_SAMPLE=1`, download the sample setlist once the
/// session page has loaded and print progress to stderr.
#[cfg(debug_assertions)]
pub fn dev_sample_selftest<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        let result = async {
            let (rows, output) = dev_sample(&app)?;
            let plan = batch::build_plan(&rows, &output, &ChartOptions::default())
                .map_err(|e| e.to_string())?;
            let token = CancelToken::default();
            let client = BridgeClient::for_batch(app.clone(), token.clone());
            let summary = batch::run(&client, &plan, &token, |e| {
                eprintln!(
                    "[dev-sample] {}",
                    serde_json::to_string(&e).unwrap_or_default()
                );
            })
            .await;
            Ok::<_, String>(summary)
        }
        .await;
        eprintln!("[dev-sample] result: {result:?}");
    });
}
