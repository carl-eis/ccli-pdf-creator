//! The SongSelect calls the app makes, behind a trait so the batch logic can be
//! tested without a webview.

use std::future::Future;

use tauri::{AppHandle, Manager, Runtime};

use super::chart::ChartOptions;
use super::{ApiError, Profile, SearchItem, SearchPage, SongDetails, parse_json, parse_pdf};
use crate::bridge::{self, BridgeRequest, page_url};
use crate::throttle::{CancelToken, Pace, Throttle};

pub const SEARCH_PAGE_SIZE: u32 = 10;

pub trait SongSelect {
    fn profile(&self) -> impl Future<Output = Result<Profile, ApiError>> + Send;

    fn search(
        &self,
        query: &str,
        page: u32,
    ) -> impl Future<Output = Result<SearchPage, ApiError>> + Send;

    fn song_details(
        &self,
        song_number: &str,
        slug: &str,
    ) -> impl Future<Output = Result<SongDetails, ApiError>> + Send;

    fn chords_pdf(
        &self,
        song_number: &str,
        slug: &str,
        key: &str,
        options: &ChartOptions,
    ) -> impl Future<Output = Result<Vec<u8>, ApiError>> + Send;
}

/// Find a song by CCLI number. `GetSongDetails` needs the slug, which only
/// search returns, so a number row resolves by searching for the number.
pub async fn resolve_number<C: SongSelect>(
    client: &C,
    song_number: &str,
) -> Result<SearchItem, ApiError> {
    let number = song_number.trim();
    if number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::NotFound);
    }
    let page = client.search(number, 1).await?;
    page.items
        .into_iter()
        .find(|i| i.song_number == number)
        .ok_or(ApiError::NotFound)
}

pub fn song_page(song_number: &str, slug: &str) -> String {
    page_url(&format!("/songs/{song_number}/{slug}"), &[])
}

pub fn chord_sheet_page(song_number: &str, slug: &str) -> String {
    page_url(&format!("/songs/{song_number}/{slug}/viewchordsheet"), &[])
}

fn search_form(query: &str, page: u32) -> Vec<(String, String)> {
    vec![
        ("numPerPage".into(), SEARCH_PAGE_SIZE.to_string()),
        ("search".into(), query.to_owned()),
        ("page".into(), page.max(1).to_string()),
        ("expandToAllSongs".into(), "false".into()),
        ("cat".into(), "all".into()),
    ]
}

fn check_ids(song_number: &str, slug: &str) -> Result<(), ApiError> {
    let ok_number = !song_number.is_empty() && song_number.chars().all(|c| c.is_ascii_digit());
    let ok_slug = !slug.is_empty()
        && slug
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok_number && ok_slug {
        Ok(())
    } else {
        Err(ApiError::Unexpected("invalid song number or slug".into()))
    }
}

/// Runs requests in the session webview, one at a time, paced by the
/// app-wide [`Throttle`].
pub struct BridgeClient<R: Runtime> {
    app: AppHandle<R>,
    cancel: Option<CancelToken>,
    pace: Pace,
}

impl<R: Runtime> BridgeClient<R> {
    /// For interactive lookups, at the browsing pace.
    pub fn new(app: AppHandle<R>) -> Self {
        Self {
            app,
            cancel: None,
            pace: Pace::Browse,
        }
    }

    /// For a download batch: cancellable, at the slower download pace.
    pub fn for_batch(app: AppHandle<R>, cancel: CancelToken) -> Self {
        Self {
            app,
            cancel: Some(cancel),
            pace: Pace::Download,
        }
    }

    async fn send<T>(
        &self,
        req: BridgeRequest,
        parse: impl FnOnce(bridge::BridgeResponse) -> Result<T, ApiError>,
    ) -> Result<T, ApiError> {
        let throttle = self.app.state::<Throttle>();
        let mut permit = throttle
            .acquire_paced(self.cancel.as_ref(), self.pace)
            .await
            .map_err(|_| ApiError::Cancelled)?;
        let result = bridge::request(&self.app, req)
            .await
            .map_err(ApiError::from)
            .and_then(parse);
        match &result {
            Ok(_) => permit.success(),
            Err(e) if e.is_pushback() => permit.backoff(),
            Err(_) => {}
        }
        result
    }

    /// `GetSongChordsHTML` (`02` §4): the on-screen chord chart, in `key`,
    /// standard chords, one column. The HTML is untrusted; the UI reads it
    /// as data and never inserts it into the page.
    pub async fn chords_html(
        &self,
        song_number: &str,
        slug: &str,
        key: &str,
    ) -> Result<String, ApiError> {
        check_ids(song_number, slug)?;
        let key = crate::keys::normalize(key)
            .ok_or_else(|| ApiError::Unexpected(format!("unsupported key {key:?}")))?;
        let mut req = BridgeRequest::get(
            "/api/GetSongChordsHTML",
            chord_sheet_page(song_number, slug),
        )
        .query("songNumber", song_number)
        .query("key", key);
        for (k, v) in chords_html_params() {
            req = req.query(k, v);
        }
        self.send(req, |r| parse_json(&r)).await
    }
}

/// `GetSongChordsHTML` parameters after `songNumber` and `key`, as captured.
fn chords_html_params() -> [(&'static str, &'static str); 3] {
    [
        ("style", "Standard"),
        ("columns", "1"),
        ("enableFontCustomization", "1"),
    ]
}

impl<R: Runtime> SongSelect for BridgeClient<R> {
    async fn profile(&self) -> Result<Profile, ApiError> {
        let req = BridgeRequest::get("/api/user/GetProfileDetails", page_url("/", &[]));
        self.send(req, |r| parse_json(&r)).await
    }

    async fn search(&self, query: &str, page: u32) -> Result<SearchPage, ApiError> {
        let query = query.trim();
        let referrer = page_url("/search/results", &[("search", query), ("cat", "all")]);
        let req = BridgeRequest::post_form(
            "/api/GetSongSearchResults",
            referrer,
            search_form(query, page),
        );
        self.send(req, |r| parse_json(&r)).await
    }

    async fn song_details(&self, song_number: &str, slug: &str) -> Result<SongDetails, ApiError> {
        check_ids(song_number, slug)?;
        let req = BridgeRequest::get("/api/GetSongDetails", song_page(song_number, slug))
            .query("songNumber", song_number)
            .query("slug", slug);
        self.send(req, |r| parse_json(&r)).await
    }

    async fn chords_pdf(
        &self,
        song_number: &str,
        slug: &str,
        key: &str,
        options: &ChartOptions,
    ) -> Result<Vec<u8>, ApiError> {
        check_ids(song_number, slug)?;
        let key = crate::keys::normalize(key)
            .ok_or_else(|| ApiError::Unexpected(format!("unsupported key {key:?}")))?;
        let mut req =
            BridgeRequest::get("/api/GetSongChordsPdf", chord_sheet_page(song_number, slug))
                .query("songNumber", song_number)
                .query("key", key);
        for (k, v) in options.pdf_params() {
            req = req.query(k, v);
        }
        self.send(req.bytes(), parse_pdf).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn referrers() {
        assert_eq!(
            chord_sheet_page("7188354", "no-one"),
            "https://songselect.ccli.com/songs/7188354/no-one/viewchordsheet"
        );
        assert_eq!(
            song_page("7188354", "no-one"),
            "https://songselect.ccli.com/songs/7188354/no-one"
        );
    }

    #[test]
    fn search_form_matches_capture() {
        let f = search_form(" ignored? ", 0);
        let names: Vec<_> = f.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(
            names,
            ["numPerPage", "search", "page", "expandToAllSongs", "cat"]
        );
        assert_eq!(f[2].1, "1");
    }

    #[test]
    fn chords_html_params_match_capture() {
        let names: Vec<_> = chords_html_params().iter().map(|(k, _)| *k).collect();
        assert_eq!(names, ["style", "columns", "enableFontCustomization"]);
    }

    #[test]
    fn ids_are_validated() {
        assert!(check_ids("7188354", "no-one").is_ok());
        assert!(check_ids("71a", "no-one").is_err());
        assert!(check_ids("7188354", "../x").is_err());
        assert!(check_ids("7188354", "").is_err());
    }
}
