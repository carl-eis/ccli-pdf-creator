//! Setlist → plan → downloads (`03` Phase 2).
//!
//! [`build_plan`] turns resolved rows into numbered files in a dated folder.
//! [`run`] downloads them one at a time, skipping files that already exist,
//! and stops (rather than retrying) when SongSelect pushes back.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::api::ApiError;
use crate::api::chart::{ChartOptions, ChartStyle};
use crate::api::client::SongSelect;
use crate::keys::{self, Choice};
use crate::naming;
use crate::throttle::CancelToken;

/// One resolved setlist row, as sent by the UI.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetlistRow {
    pub song_number: String,
    pub slug: String,
    pub title: String,
    /// Keys to download, plus [`keys::NASHVILLE`] for a number chart.
    pub keys: Vec<String>,
    /// The song's original key: what a Nashville chart is requested in.
    #[serde(default)]
    pub default_key: String,
    /// Per-song override of the global chart options.
    #[serde(default)]
    pub options: Option<ChartOptions>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputSpec {
    pub base_dir: String,
    /// `YYYY-MM-DD`.
    pub date: String,
    #[serde(default)]
    pub setlist_name: Option<String>,
    /// Put `[<CCLI number>]` in file names, before the key.
    #[serde(default = "yes")]
    pub include_ccli_number: bool,
}

fn yes() -> bool {
    true
}

impl OutputSpec {
    fn ccli_number<'a>(&self, row: &'a SetlistRow) -> Option<&'a str> {
        self.include_ccli_number.then_some(row.song_number.trim())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PlanError {
    #[error("choose an output folder")]
    NoFolder,
    #[error("the date must look like 2026-12-13")]
    BadDate,
    #[error("the setlist is empty")]
    Empty,
    #[error("row {0} is not resolved to a SongSelect song yet")]
    Unresolved(usize),
    #[error("row {0} has no key selected")]
    NoKeys(usize),
    #[error("row {row} has a key SongSelect does not offer: {key}")]
    BadKey { row: usize, key: String },
}

impl Serialize for PlanError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

/// One file to download.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub index: usize,
    /// Zero-based setlist row.
    pub row: usize,
    pub song_number: String,
    pub slug: String,
    pub title: String,
    /// The key sent to SongSelect (the original key for a Nashville chart).
    pub key: String,
    pub file_name: String,
    #[serde(skip)]
    pub options: ChartOptions,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub dir: PathBuf,
    pub jobs: Vec<Job>,
}

impl Plan {
    pub fn path_of(&self, job: &Job) -> PathBuf {
        self.dir.join(&job.file_name)
    }
}

pub fn build_plan(
    rows: &[SetlistRow],
    output: &OutputSpec,
    defaults: &ChartOptions,
) -> Result<Plan, PlanError> {
    let dir = plan_dir(output)?;
    if rows.is_empty() {
        return Err(PlanError::Empty);
    }
    let mut jobs = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        let human = r + 1;
        if !is_resolved(row) {
            return Err(PlanError::Unresolved(human));
        }
        let row_keys = row_keys(row, human)?;
        if row_keys.is_empty() {
            return Err(PlanError::NoKeys(human));
        }
        let options = row.options.unwrap_or(*defaults).normalized();
        for (k, choice) in row_keys.iter().enumerate() {
            let (key, options) = match choice {
                Choice::Key(key) => (*key, options),
                Choice::Nashville => (
                    keys::default_key(std::slice::from_ref(&row.default_key)),
                    ChartOptions {
                        style: ChartStyle::Number,
                        ..options
                    },
                ),
            };
            jobs.push(Job {
                index: jobs.len(),
                row: r,
                song_number: row.song_number.trim().to_owned(),
                slug: row.slug.trim().to_owned(),
                title: row.title.clone(),
                key: key.to_owned(),
                file_name: naming::file_name(
                    r,
                    rows.len(),
                    k,
                    row_keys.len(),
                    &row.title,
                    choice.label(),
                    output.ccli_number(row),
                ),
                options,
            });
        }
    }
    Ok(Plan { dir, jobs })
}

fn plan_dir(output: &OutputSpec) -> Result<PathBuf, PlanError> {
    if output.base_dir.trim().is_empty() {
        return Err(PlanError::NoFolder);
    }
    let date = naming::parse_date(&output.date).ok_or(PlanError::BadDate)?;
    Ok(naming::output_dir(
        Path::new(output.base_dir.trim()),
        date,
        output.setlist_name.as_deref(),
    ))
}

fn is_resolved(row: &SetlistRow) -> bool {
    !row.song_number.trim().is_empty() && !row.slug.trim().is_empty()
}

/// The row's keys (and Nashville chart), normalized and de-duplicated, in
/// the order given.
fn row_keys(row: &SetlistRow, human: usize) -> Result<Vec<Choice>, PlanError> {
    let mut out: Vec<Choice> = Vec::new();
    for k in &row.keys {
        let choice = Choice::parse(k).ok_or_else(|| PlanError::BadKey {
            row: human,
            key: k.clone(),
        })?;
        if !out.contains(&choice) {
            out.push(choice);
        }
    }
    Ok(out)
}

/// Why a preview entry is not a file yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Pending {
    /// The row still needs a SongSelect song.
    NeedsMatch,
    /// The row has a song but no key.
    NoKey,
}

/// One line of the file preview: a planned file, or a placeholder for a row
/// that is not ready yet, numbered exactly as the final plan will number it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviewEntry {
    pub row: usize,
    /// `None` for placeholders.
    pub key: Option<String>,
    /// The file name, or `NN - <Title>` for a placeholder.
    pub name: String,
    pub pending: Option<Pending>,
}

/// Like [`build_plan`], but rows that are not ready become placeholders
/// instead of errors, so the UI can show the whole running order.
pub fn preview(
    rows: &[SetlistRow],
    output: &OutputSpec,
) -> Result<(PathBuf, Vec<PreviewEntry>), PlanError> {
    let dir = plan_dir(output)?;
    let mut out = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        let prefix = naming::number_prefix(r, rows.len(), 0, 1);
        if !is_resolved(row) {
            out.push(PreviewEntry {
                row: r,
                key: None,
                name: format!("{prefix} - …"),
                pending: Some(Pending::NeedsMatch),
            });
            continue;
        }
        let row_keys = row_keys(row, r + 1)?;
        if row_keys.is_empty() {
            let title = naming::sanitize_component(&row.title, naming::MAX_TITLE_CHARS)
                .unwrap_or_else(|| "Untitled".to_owned());
            out.push(PreviewEntry {
                row: r,
                key: None,
                name: format!("{prefix} - {title}"),
                pending: Some(Pending::NoKey),
            });
            continue;
        }
        for (k, choice) in row_keys.iter().enumerate() {
            let label = choice.label();
            out.push(PreviewEntry {
                row: r,
                key: Some(label.to_owned()),
                name: naming::file_name(
                    r,
                    rows.len(),
                    k,
                    row_keys.len(),
                    &row.title,
                    label,
                    output.ccli_number(row),
                ),
                pending: None,
            });
        }
    }
    Ok((dir, out))
}

// ---------------------------------------------------------------------------
// Running

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemStatus {
    Queued,
    Downloading,
    Done,
    Skipped,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub dir: PathBuf,
    pub done: usize,
    pub skipped: usize,
    pub failed: usize,
    /// Still queued when the run ended (cancelled or stopped).
    pub not_run: usize,
    pub cancelled: bool,
    /// Why the run stopped early, if SongSelect pushed back.
    pub stopped: Option<ApiError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum ProgressEvent {
    Started {
        total: usize,
        dir: PathBuf,
        /// File names in job order, so the UI can label every item.
        files: Vec<String>,
        /// The zero-based setlist row of each file, in job order.
        rows: Vec<usize>,
    },
    Item {
        index: usize,
        status: ItemStatus,
        message: Option<String>,
    },
    /// The run stopped to protect the account; the user must act.
    Paused {
        reason: ApiError,
    },
    Finished {
        summary: Summary,
    },
}

struct Run<'a, F: Fn(ProgressEvent)> {
    plan: &'a Plan,
    status: Vec<ItemStatus>,
    emit: F,
}

impl<F: Fn(ProgressEvent)> Run<'_, F> {
    fn set(&mut self, index: usize, status: ItemStatus, message: Option<String>) {
        self.status[index] = status;
        (self.emit)(ProgressEvent::Item {
            index,
            status,
            message,
        });
    }

    fn finish(self, cancelled: bool, stopped: Option<ApiError>) -> Summary {
        if let Some(reason) = &stopped {
            (self.emit)(ProgressEvent::Paused {
                reason: reason.clone(),
            });
        }
        let count = |s| self.status.iter().filter(|x| **x == s).count();
        let summary = Summary {
            dir: self.plan.dir.clone(),
            done: count(ItemStatus::Done),
            skipped: count(ItemStatus::Skipped),
            failed: count(ItemStatus::Failed),
            not_run: count(ItemStatus::Queued),
            cancelled,
            stopped,
        };
        (self.emit)(ProgressEvent::Finished {
            summary: summary.clone(),
        });
        summary
    }
}

/// Run a request, retrying once on a network error (never on pushback).
async fn once_more_on_network<T, Fut>(mut f: impl FnMut() -> Fut) -> Result<T, ApiError>
where
    Fut: std::future::Future<Output = Result<T, ApiError>>,
{
    match f().await {
        Err(ApiError::Network(_)) => f().await,
        other => other,
    }
}

/// After pushback, re-check the profile once so the user sees the real reason.
async fn confirm_reason<C: SongSelect>(client: &C, err: ApiError) -> ApiError {
    if err == ApiError::SessionExpired {
        return err;
    }
    match client.profile().await {
        Ok(p) if !p.signed_in => ApiError::SessionExpired,
        _ => err,
    }
}

fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".part");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Download every job in the plan, in order, one request at a time.
pub async fn run<C: SongSelect>(
    client: &C,
    plan: &Plan,
    cancel: &CancelToken,
    emit: impl Fn(ProgressEvent),
) -> Summary {
    let mut run = Run {
        plan,
        status: vec![ItemStatus::Queued; plan.jobs.len()],
        emit,
    };
    (run.emit)(ProgressEvent::Started {
        total: plan.jobs.len(),
        dir: plan.dir.clone(),
        files: plan.jobs.iter().map(|j| j.file_name.clone()).collect(),
        rows: plan.jobs.iter().map(|j| j.row).collect(),
    });

    for job in &plan.jobs {
        if naming::already_downloaded(&plan.path_of(job)) {
            run.set(
                job.index,
                ItemStatus::Skipped,
                Some("already downloaded".into()),
            );
        }
    }
    if run.status.iter().all(|s| *s != ItemStatus::Queued) {
        return run.finish(false, None);
    }

    // `Ping` cannot tell signed-out from signed-in; the profile can (`02` §10.2).
    match client.profile().await {
        Ok(p) if p.signed_in => {}
        Ok(_) => return run.finish(false, Some(ApiError::SessionExpired)),
        Err(ApiError::Cancelled) => return run.finish(true, None),
        Err(e) => return run.finish(false, Some(e)),
    }

    let mut row_start = 0;
    while row_start < plan.jobs.len() {
        let row = plan.jobs[row_start].row;
        let row_end = plan.jobs[row_start..]
            .iter()
            .position(|j| j.row != row)
            .map_or(plan.jobs.len(), |n| row_start + n);
        let pending: Vec<&Job> = plan.jobs[row_start..row_end]
            .iter()
            .filter(|j| run.status[j.index] == ItemStatus::Queued)
            .collect();
        row_start = row_end;
        if pending.is_empty() {
            continue;
        }
        if cancel.is_cancelled() {
            return run.finish(true, None);
        }

        // Details first: confirms the song and that chord charts are allowed.
        let first = pending[0];
        let details =
            once_more_on_network(|| client.song_details(&first.song_number, &first.slug)).await;
        let problem = match details {
            Ok(d) => d.chords_problem(),
            Err(ApiError::Cancelled) => return run.finish(true, None),
            Err(e) if e.pauses_batch() => {
                let reason = confirm_reason(client, e).await;
                return run.finish(false, Some(reason));
            }
            Err(e) => Some(e),
        };
        if let Some(e) = problem {
            for job in &pending {
                run.set(job.index, ItemStatus::Failed, Some(e.to_string()));
            }
            continue;
        }

        for job in pending {
            if cancel.is_cancelled() {
                return run.finish(true, None);
            }
            run.set(job.index, ItemStatus::Downloading, None);
            let pdf = once_more_on_network(|| {
                client.chords_pdf(&job.song_number, &job.slug, &job.key, &job.options)
            })
            .await;
            match pdf {
                Ok(bytes) => match write_atomically(&plan.path_of(job), &bytes) {
                    Ok(()) => run.set(job.index, ItemStatus::Done, None),
                    Err(e) => run.set(
                        job.index,
                        ItemStatus::Failed,
                        Some(format!("could not save the file: {e}")),
                    ),
                },
                Err(ApiError::Cancelled) => {
                    run.set(job.index, ItemStatus::Queued, None);
                    return run.finish(true, None);
                }
                Err(e) if e.pauses_batch() => {
                    run.set(job.index, ItemStatus::Queued, Some(e.to_string()));
                    let reason = confirm_reason(client, e).await;
                    return run.finish(false, Some(reason));
                }
                Err(e) => run.set(job.index, ItemStatus::Failed, Some(e.to_string())),
            }
        }
    }
    run.finish(false, None)
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use super::*;
    use crate::api::{Profile, SearchPage, SongDetails};

    fn row(n: &str, slug: &str, title: &str, keys: &[&str]) -> SetlistRow {
        SetlistRow {
            song_number: n.into(),
            slug: slug.into(),
            title: title.into(),
            keys: keys.iter().map(|k| (*k).to_owned()).collect(),
            default_key: String::new(),
            options: None,
        }
    }

    fn temp_dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ccli-batch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn output(base: &Path) -> OutputSpec {
        OutputSpec {
            base_dir: base.display().to_string(),
            date: "2026-12-13".into(),
            setlist_name: Some("Morning".into()),
            include_ccli_number: false,
        }
    }

    fn setlist() -> Vec<SetlistRow> {
        vec![
            row("7188354", "no-one", "No One", &["G"]),
            row(
                "6333821",
                "this-is-amazing-grace",
                "This Is Amazing Grace",
                &["A", "bb"],
            ),
            row("22025", "amazing-grace", "Amazing Grace", &["D"]),
        ]
    }

    // ----- plan

    #[test]
    fn plan_numbers_files_in_setlist_order() {
        let plan = build_plan(
            &setlist(),
            &output(Path::new("/out")),
            &ChartOptions::default(),
        )
        .unwrap();
        assert_eq!(plan.dir, Path::new("/out").join("2026-12-13 - Morning"));
        let names: Vec<_> = plan.jobs.iter().map(|j| j.file_name.as_str()).collect();
        assert_eq!(
            names,
            [
                "01 - No One (G).pdf",
                "02.1 - This Is Amazing Grace (A).pdf",
                "02.2 - This Is Amazing Grace (Bb).pdf",
                "03 - Amazing Grace (D).pdf",
            ]
        );
        assert_eq!(plan.jobs[2].key, "Bb");
        assert_eq!(plan.jobs[3].index, 3);
    }

    #[test]
    fn plan_dedupes_keys_and_applies_overrides() {
        let mut rows = vec![row("1", "a", "A", &["G", "g", "G"])];
        rows[0].options = Some(ChartOptions {
            columns: 2,
            ..Default::default()
        });
        let plan = build_plan(&rows, &output(Path::new("/o")), &ChartOptions::default()).unwrap();
        assert_eq!(plan.jobs.len(), 1);
        assert_eq!(plan.jobs[0].file_name, "01 - A (G).pdf");
        assert_eq!(plan.jobs[0].options.columns, 2);
    }

    #[test]
    fn nashville_chart_uses_numbers_in_the_original_key() {
        let mut rows = vec![row("1", "a", "Song", &["E", "Numbers"])];
        rows[0].default_key = "D".into();
        let plan = build_plan(&rows, &output(Path::new("/o")), &ChartOptions::default()).unwrap();
        let names: Vec<_> = plan.jobs.iter().map(|j| j.file_name.as_str()).collect();
        assert_eq!(names, ["01.1 - Song (E).pdf", "01.2 - Song (Numbers).pdf"]);
        assert_eq!(plan.jobs[0].options.style, ChartStyle::Standard);
        assert_eq!(plan.jobs[1].key, "D");
        assert_eq!(plan.jobs[1].options.style, ChartStyle::Number);

        // No usable original key: the site's fallback.
        let rows = [row("1", "a", "Song", &["numbers", "Numbers"])];
        let plan = build_plan(&rows, &output(Path::new("/o")), &ChartOptions::default()).unwrap();
        assert_eq!(plan.jobs.len(), 1);
        assert_eq!(plan.jobs[0].key, keys::FALLBACK);
        assert_eq!(plan.jobs[0].file_name, "01 - Song (Numbers).pdf");

        let (_, entries) = preview(&rows, &output(Path::new("/o"))).unwrap();
        assert_eq!(entries[0].key.as_deref(), Some("Numbers"));
    }

    #[test]
    fn ccli_number_in_file_names_when_asked() {
        let mut out = output(Path::new("/o"));
        out.include_ccli_number = true;
        let rows = [row(" 7188354 ", "no-one", "No One", &["G", "Numbers"])];
        let plan = build_plan(&rows, &out, &ChartOptions::default()).unwrap();
        let names: Vec<_> = plan.jobs.iter().map(|j| j.file_name.as_str()).collect();
        assert_eq!(
            names,
            [
                "01.1 - No One - [7188354] (G).pdf",
                "01.2 - No One - [7188354] (Numbers).pdf",
            ]
        );
        let (_, entries) = preview(&rows, &out).unwrap();
        assert_eq!(entries[0].name, names[0]);
    }

    #[test]
    fn output_spec_includes_the_ccli_number_by_default() {
        let o: OutputSpec =
            serde_json::from_str(r#"{"baseDir":"/o","date":"2026-12-13"}"#).unwrap();
        assert!(o.include_ccli_number);
        let o: OutputSpec = serde_json::from_str(
            r#"{"baseDir":"/o","date":"2026-12-13","includeCcliNumber":false}"#,
        )
        .unwrap();
        assert!(!o.include_ccli_number);
    }

    #[test]
    fn plan_errors() {
        let d = ChartOptions::default();
        let out = output(Path::new("/o"));
        assert_eq!(build_plan(&[], &out, &d), Err(PlanError::Empty));
        let mut bad = out.clone();
        bad.date = "next sunday".into();
        assert_eq!(build_plan(&setlist(), &bad, &d), Err(PlanError::BadDate));
        let mut nofolder = out.clone();
        nofolder.base_dir = " ".into();
        assert_eq!(
            build_plan(&setlist(), &nofolder, &d),
            Err(PlanError::NoFolder)
        );
        assert_eq!(
            build_plan(&[row("", "", "X", &["G"])], &out, &d),
            Err(PlanError::Unresolved(1))
        );
        assert_eq!(
            build_plan(&[row("1", "a", "X", &[])], &out, &d),
            Err(PlanError::NoKeys(1))
        );
        assert_eq!(
            build_plan(&[row("1", "a", "X", &["A#"])], &out, &d),
            Err(PlanError::BadKey {
                row: 1,
                key: "A#".into()
            })
        );
    }

    #[test]
    fn preview_keeps_unready_rows_in_place() {
        let out = output(Path::new("/o"));
        let rows = [
            row("1", "a", "First", &["G", "A"]),
            row("", "", "typed name", &[]),
            row("3", "c", "Third: Live", &[]),
        ];
        let (_, entries) = preview(&rows, &out).unwrap();
        let names: Vec<_> = entries
            .iter()
            .map(|e| (e.name.as_str(), e.pending))
            .collect();
        assert_eq!(
            names,
            vec![
                ("01.1 - First (G).pdf", None),
                ("01.2 - First (A).pdf", None),
                ("02 - …", Some(Pending::NeedsMatch)),
                ("03 - Third- Live", Some(Pending::NoKey)),
            ]
        );
        assert_eq!(entries[1].key.as_deref(), Some("A"));
        assert!(preview(&[], &out).unwrap().1.is_empty());
        let mut nofolder = out.clone();
        nofolder.base_dir = String::new();
        assert_eq!(preview(&rows, &nofolder), Err(PlanError::NoFolder));
    }

    // ----- run

    #[derive(Default)]
    struct Fake {
        signed_in: bool,
        details: Mutex<VecDeque<Result<SongDetails, ApiError>>>,
        pdfs: Mutex<VecDeque<Result<Vec<u8>, ApiError>>>,
        profile_after_error: Option<bool>,
        profile_calls: Mutex<usize>,
        calls: Mutex<Vec<String>>,
        cancel_on_pdf: Option<(usize, CancelToken)>,
    }

    fn ok_details() -> Result<SongDetails, ApiError> {
        let mut d = SongDetails::default();
        d.products.chords.exists = true;
        d.products.chords.authorized = true;
        Ok(d)
    }

    fn pdf() -> Result<Vec<u8>, ApiError> {
        Ok(b"%PDF-1.4 fake".to_vec())
    }

    impl Fake {
        fn new(
            details: Vec<Result<SongDetails, ApiError>>,
            pdfs: Vec<Result<Vec<u8>, ApiError>>,
        ) -> Self {
            Self {
                signed_in: true,
                details: Mutex::new(details.into()),
                pdfs: Mutex::new(pdfs.into()),
                ..Default::default()
            }
        }

        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl SongSelect for Fake {
        async fn profile(&self) -> Result<Profile, ApiError> {
            let mut n = self.profile_calls.lock().unwrap();
            *n += 1;
            self.calls.lock().unwrap().push("profile".into());
            let signed_in = match (*n, self.profile_after_error) {
                (1, _) | (_, None) => self.signed_in,
                (_, Some(s)) => s,
            };
            Ok(Profile {
                signed_in,
                ..Default::default()
            })
        }

        async fn search(&self, _q: &str, _p: u32) -> Result<SearchPage, ApiError> {
            unreachable!("batch never searches")
        }

        async fn song_details(&self, n: &str, _slug: &str) -> Result<SongDetails, ApiError> {
            self.calls.lock().unwrap().push(format!("details {n}"));
            self.details
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(ok_details)
        }

        async fn chords_pdf(
            &self,
            n: &str,
            _slug: &str,
            key: &str,
            _o: &ChartOptions,
        ) -> Result<Vec<u8>, ApiError> {
            let count = {
                let mut c = self.calls.lock().unwrap();
                c.push(format!("pdf {n} {key}"));
                c.iter().filter(|s| s.starts_with("pdf")).count()
            };
            if let Some((at, token)) = &self.cancel_on_pdf
                && count == *at
            {
                token.cancel();
            }
            self.pdfs.lock().unwrap().pop_front().unwrap_or_else(pdf)
        }
    }

    struct Harness {
        base: PathBuf,
        plan: Plan,
        events: Mutex<Vec<ProgressEvent>>,
    }

    impl Harness {
        fn new() -> Self {
            let base = temp_dir();
            let plan = build_plan(&setlist(), &output(&base), &ChartOptions::default()).unwrap();
            Self {
                base,
                plan,
                events: Mutex::new(Vec::new()),
            }
        }

        async fn run(&self, client: &Fake, cancel: &CancelToken) -> Summary {
            run(client, &self.plan, cancel, |e| {
                self.events.lock().unwrap().push(e)
            })
            .await
        }

        fn exists(&self, i: usize) -> bool {
            self.plan.path_of(&self.plan.jobs[i]).exists()
        }

        fn final_status(&self, index: usize) -> Option<ItemStatus> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .rev()
                .find_map(|e| match e {
                    ProgressEvent::Item {
                        index: i, status, ..
                    } if *i == index => Some(*status),
                    _ => None,
                })
        }
    }

    impl Drop for Harness {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.base);
        }
    }

    #[tokio::test]
    async fn downloads_everything_in_order() {
        let h = Harness::new();
        let fake = Fake::new(vec![], vec![]);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!((s.done, s.skipped, s.failed, s.not_run), (4, 0, 0, 0));
        assert_eq!(s.stopped, None);
        assert_eq!(
            fake.calls(),
            [
                "profile",
                "details 7188354",
                "pdf 7188354 G",
                "details 6333821",
                "pdf 6333821 A",
                "pdf 6333821 Bb",
                "details 22025",
                "pdf 22025 D",
            ]
        );
        for i in 0..4 {
            assert!(h.exists(i));
        }
        let written = std::fs::read(h.plan.path_of(&h.plan.jobs[0])).unwrap();
        assert!(written.starts_with(b"%PDF-"));
        let ev = h.events.lock().unwrap();
        assert!(matches!(
            ev.first(),
            Some(ProgressEvent::Started { total: 4, files, .. }) if files[1] == "02.1 - This Is Amazing Grace (A).pdf"
        ));
        assert!(matches!(ev.last(), Some(ProgressEvent::Finished { .. })));
        // No leftover temp files.
        let leftovers = std::fs::read_dir(&h.plan.dir)
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .path()
                    .extension()
                    .is_some_and(|x| x == "part")
            })
            .count();
        assert_eq!(leftovers, 0);
    }

    #[tokio::test]
    async fn skips_existing_without_any_request() {
        let h = Harness::new();
        std::fs::create_dir_all(&h.plan.dir).unwrap();
        for j in &h.plan.jobs {
            std::fs::write(h.plan.path_of(j), b"%PDF-old").unwrap();
        }
        let fake = Fake::new(vec![], vec![]);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!(s.skipped, 4);
        assert!(fake.calls().is_empty());
    }

    #[tokio::test]
    async fn retry_only_fetches_missing_files() {
        let h = Harness::new();
        std::fs::create_dir_all(&h.plan.dir).unwrap();
        // Rows 1 and 3 already done; row 2 has one of its two keys.
        for i in [0, 1, 3] {
            std::fs::write(h.plan.path_of(&h.plan.jobs[i]), b"%PDF-old").unwrap();
        }
        let fake = Fake::new(vec![], vec![]);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!((s.done, s.skipped), (1, 3));
        assert_eq!(
            fake.calls(),
            ["profile", "details 6333821", "pdf 6333821 Bb"]
        );
    }

    #[tokio::test]
    async fn signed_out_stops_before_downloading() {
        let h = Harness::new();
        let mut fake = Fake::new(vec![], vec![]);
        fake.signed_in = false;
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!(s.stopped, Some(ApiError::SessionExpired));
        assert_eq!(s.not_run, 4);
        assert_eq!(fake.calls(), ["profile"]);
        assert!(
            h.events
                .lock()
                .unwrap()
                .iter()
                .any(|e| matches!(e, ProgressEvent::Paused { .. }))
        );
    }

    #[tokio::test]
    async fn unauthorized_song_fails_and_the_rest_continue() {
        let h = Harness::new();
        let mut denied = ok_details().unwrap();
        denied.products.chords.authorized = false;
        let fake = Fake::new(vec![Ok(denied)], vec![]);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!((s.done, s.failed), (3, 1));
        assert_eq!(h.final_status(0), Some(ItemStatus::Failed));
        assert!(!h.exists(0));
        assert!(h.exists(3));
    }

    #[tokio::test]
    async fn not_found_fails_every_key_of_that_row() {
        let h = Harness::new();
        let fake = Fake::new(vec![ok_details(), Err(ApiError::NotFound)], vec![]);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!((s.done, s.failed), (2, 2));
        assert_eq!(h.final_status(1), Some(ItemStatus::Failed));
        assert_eq!(h.final_status(2), Some(ItemStatus::Failed));
    }

    #[tokio::test]
    async fn challenge_mid_run_pauses_and_rechecks_profile() {
        let h = Harness::new();
        let fake = Fake::new(
            vec![],
            vec![pdf(), Err(ApiError::Challenged("HTTP 403".into()))],
        );
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!(s.stopped, Some(ApiError::Challenged("HTTP 403".into())));
        assert_eq!((s.done, s.not_run), (1, 3));
        assert_eq!(h.final_status(1), Some(ItemStatus::Queued));
        // Profile at the start, then exactly one re-check; no retry of the PDF.
        let calls = fake.calls();
        assert_eq!(calls.iter().filter(|c| *c == "profile").count(), 2);
        assert_eq!(calls.iter().filter(|c| *c == "pdf 6333821 A").count(), 1);
    }

    #[tokio::test]
    async fn pushback_reported_as_expired_when_profile_says_signed_out() {
        let h = Harness::new();
        let mut fake = Fake::new(vec![Err(ApiError::RateLimited)], vec![]);
        fake.profile_after_error = Some(false);
        let s = h.run(&fake, &CancelToken::default()).await;
        assert_eq!(s.stopped, Some(ApiError::SessionExpired));
    }

    #[tokio::test]
    async fn network_error_is_retried_once() {
        let h = Harness::new();
        let net = || Err(ApiError::Network("timeout".into()));
        let fake = Fake::new(vec![], vec![net(), pdf(), net(), net()]);
        let s = h.run(&fake, &CancelToken::default()).await;
        // Job 0: fails then succeeds. Job 1: fails twice → failed. Rest fine.
        assert_eq!((s.done, s.failed), (3, 1));
        assert_eq!(h.final_status(1), Some(ItemStatus::Failed));
    }

    #[tokio::test]
    async fn cancel_stops_between_requests() {
        let h = Harness::new();
        let token = CancelToken::default();
        let mut fake = Fake::new(vec![], vec![]);
        fake.cancel_on_pdf = Some((2, token.clone()));
        let s = h.run(&fake, &token).await;
        assert!(s.cancelled);
        assert_eq!((s.done, s.not_run), (2, 2));
        assert_eq!(
            fake.calls().iter().filter(|c| c.starts_with("pdf")).count(),
            2
        );
    }

    #[tokio::test]
    async fn events_serialize_for_the_ui() {
        let e = ProgressEvent::Item {
            index: 2,
            status: ItemStatus::Downloading,
            message: None,
        };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["event"], "item");
        assert_eq!(v["data"]["status"], "downloading");
        let p = serde_json::to_value(ProgressEvent::Paused {
            reason: ApiError::SessionExpired,
        })
        .unwrap();
        assert_eq!(p["data"]["reason"]["kind"], "sessionExpired");
    }
}
