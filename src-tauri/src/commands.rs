//! Commands the main window calls. Thin wrappers over `api`, `batch` and
//! `naming`; every SongSelect request goes through the throttled bridge.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::api::ApiError;
use crate::api::chart::ChartOptions;
use crate::api::client::{self, BridgeClient, SongSelect};
use crate::api::{SearchPage, SongDetails};
use crate::batch::{self, OutputSpec, ProgressEvent, SetlistRow, Summary};
use crate::db::{self, CachedSong, Db, DbError, Level, SavedItem, SetlistInput, SetlistSummary};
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
    /// song. Empty when SongSelect doesn't send lyrics, and always empty for
    /// a song served from the cache (lyrics are never stored).
    pub lyrics: Vec<LyricSection>,
    /// Set (ms since the epoch) when these facts came from the local cache
    /// rather than SongSelect just now.
    pub cached_at: Option<i64>,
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
            cached_at: None,
        }
    }

    /// From cached facts: no lyrics, and the chord-chart check is left to
    /// the download, which always asks SongSelect first.
    fn from_cache(c: CachedSong) -> Self {
        let default_key = keys::default_key(&[c.default_key]);
        Self {
            title: c.title,
            slug: c.slug,
            song_number: c.ccli_number,
            authors: c.authors,
            default_key,
            key_options: keys::keys_for(Some(default_key)),
            chords_problem: None,
            lyrics: Vec::new(),
            cached_at: Some(c.fetched_at),
        }
    }

    fn to_cache(&self) -> CachedSong {
        CachedSong {
            ccli_number: self.song_number.clone(),
            title: self.title.clone(),
            slug: self.slug.clone(),
            authors: self.authors.clone(),
            default_key: self.default_key.to_owned(),
            fetched_at: db::now_ms(),
        }
    }
}

/// Remember a song's facts after a live lookup.
fn remember<R: Runtime>(app: &AppHandle<R>, view: &SongView) {
    if let Some(db) = app.try_state::<Db>()
        && let Err(e) = db.put_song(&view.to_cache())
    {
        let _ = db.log(
            Level::Warn,
            "cache",
            &format!("Couldn't cache song facts: {e}"),
        );
    }
}

/// Always asks SongSelect (it's also the "Refresh" for cached facts), then
/// updates the cache.
#[tauri::command]
pub async fn get_song<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
    slug: String,
) -> Result<SongView, ApiError> {
    let d = BridgeClient::new(app.clone())
        .song_details(&song_number, &slug)
        .await?;
    let view = SongView::new(d, &song_number, &slug);
    remember(&app, &view);
    Ok(view)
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
/// A cached slug saves the search; the details are always live, for the
/// lyrics and the chord-chart check.
#[tauri::command]
pub async fn resolve_song_number<R: Runtime>(
    app: AppHandle<R>,
    song_number: String,
) -> Result<SongView, ApiError> {
    let number = song_number.trim();
    let cached = app
        .try_state::<Db>()
        .and_then(|db| db.cached_song(number).ok().flatten());
    let c = BridgeClient::new(app.clone());
    let (number, slug) = match cached {
        Some(s) => {
            db::log(
                &app,
                Level::Info,
                "cache",
                &format!("CCLI #{number}: slug from cache, search skipped"),
            );
            (s.ccli_number, s.slug)
        }
        None => {
            let item = client::resolve_number(&c, number).await?;
            (item.song_number, item.slug)
        }
    };
    let d = c.song_details(&number, &slug).await?;
    let view = SongView::new(d, &number, &slug);
    remember(&app, &view);
    Ok(view)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedItem {
    #[serde(flatten)]
    pub item: SavedItem,
    /// The song's cached facts, so the row needs no request; null if the
    /// song isn't cached (the UI looks it up) or the row was unmatched.
    pub song: Option<SongView>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedSetlist {
    #[serde(flatten)]
    pub summary: SetlistSummary,
    pub items: Vec<LoadedItem>,
}

#[tauri::command]
pub fn save_setlist(db: State<'_, Db>, setlist: SetlistInput) -> Result<SetlistSummary, DbError> {
    let id = db.save_setlist(&setlist)?;
    let _ = db.log(
        Level::Info,
        "setlists",
        &format!(
            "Saved set list #{id} ({} {})",
            setlist.items.len(),
            if setlist.items.len() == 1 {
                "song"
            } else {
                "songs"
            }
        ),
    );
    db.list_setlists()?
        .into_iter()
        .find(|l| l.id == id)
        .ok_or_else(|| DbError::Invalid("the saved set list vanished".into()))
}

/// A saved set list, with each song's cached facts. Makes no requests.
#[tauri::command]
pub fn load_setlist(db: State<'_, Db>, id: i64) -> Result<LoadedSetlist, DbError> {
    let (summary, items) = db
        .load_setlist(id)?
        .ok_or_else(|| DbError::Invalid("that set list no longer exists".into()))?;
    let items: Vec<LoadedItem> = items
        .into_iter()
        .map(|item| {
            let song = item
                .song_number
                .as_deref()
                .and_then(|n| db.cached_song(n).ok().flatten())
                .map(SongView::from_cache);
            LoadedItem { item, song }
        })
        .collect();
    let cached = items.iter().filter(|i| i.song.is_some()).count();
    let _ = db.log(
        Level::Info,
        "setlists",
        &format!(
            "Loaded set list #{id}: {cached} of {} songs from cache",
            items.len()
        ),
    );
    Ok(LoadedSetlist { summary, items })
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
    db::log(
        &app,
        Level::Info,
        "download",
        &format!("Download started: {} files", plan.jobs.len()),
    );
    let client = BridgeClient::for_batch(app.clone(), token.clone());
    let summary = batch::run(&client, &plan, &token, |e| {
        let _ = on_event.send(e);
    })
    .await;
    *active.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let (level, how) = match (&summary.stopped, summary.cancelled) {
        (Some(e), _) => (Level::Warn, format!("stopped: {e}")),
        (None, true) => (Level::Info, "cancelled".to_owned()),
        (None, false) if summary.failed > 0 => (Level::Warn, "finished".to_owned()),
        _ => (Level::Info, "finished".to_owned()),
    };
    db::log(
        &app,
        level,
        "download",
        &format!(
            "Download {how}: {} saved, {} already there, {} failed, {} not run",
            summary.done, summary.skipped, summary.failed, summary.not_run
        ),
    );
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListenService {
    Spotify,
    Youtube,
}

/// A search on `service` for the song's title and its first writer.
fn listen_url(service: ListenService, title: &str, author: Option<&str>) -> String {
    let query = [Some(title), author]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let query = crate::bridge::truncate(&query, 200);
    match service {
        ListenService::Spotify => {
            let mut url = tauri::Url::parse("https://open.spotify.com/search").expect("static");
            url.path_segments_mut()
                .expect("http URL has segments")
                .push(&query);
            url.to_string()
        }
        ListenService::Youtube => {
            let mut url = tauri::Url::parse("https://www.youtube.com/results").expect("static");
            url.query_pairs_mut().append_pair("search_query", &query);
            url.to_string()
        }
    }
}

/// Open a Spotify or YouTube search for the song in the browser. Makes no
/// requests of its own: the UI only names the service, and the URL is always
/// one of the two search pages.
#[tauri::command]
pub fn open_song_link<R: Runtime>(
    app: AppHandle<R>,
    title: String,
    author: Option<String>,
    service: ListenService,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if title.trim().is_empty() {
        return Err("the song has no title".into());
    }
    let url = listen_url(service, &title, author.as_deref());
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("couldn't open the browser: {e}"))
}

/// Dev-only sample: a hard-coded 3-song setlist into `Downloads/ccli-dev`.
fn dev_sample<R: Runtime>(app: &AppHandle<R>) -> Result<(Vec<SetlistRow>, OutputSpec), String> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listen_urls_search_title_and_writer() {
        assert_eq!(
            listen_url(ListenService::Spotify, "No One", Some("Chandler Moore")),
            "https://open.spotify.com/search/No%20One%20Chandler%20Moore"
        );
        assert_eq!(
            listen_url(ListenService::Youtube, "Amazing Grace", Some("John Newton")),
            "https://www.youtube.com/results?search_query=Amazing+Grace+John+Newton"
        );
    }

    #[test]
    fn listen_urls_escape_and_skip_a_missing_writer() {
        assert_eq!(
            listen_url(ListenService::Spotify, "A/B?#&", None),
            "https://open.spotify.com/search/A%2FB%3F%23&"
        );
        assert_eq!(
            listen_url(ListenService::Youtube, " No One ", Some("  ")),
            "https://www.youtube.com/results?search_query=No+One"
        );
    }
}
