//! Typed SongSelect API (`02`): models, envelope parsing and error mapping.
//!
//! Everything here treats bridge responses as untrusted input. Requests go
//! through [`client::SongSelect`]; the real implementation runs them in the
//! session webview, paced by [`crate::throttle`].

pub mod chart;
pub mod client;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::bridge::{Body, BridgeError, BridgeResponse, truncate};

// ---------------------------------------------------------------------------
// Errors

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ApiError {
    #[error("your SongSelect session has expired; log in again")]
    SessionExpired,
    #[error("SongSelect refused the request ({0}); stopping to protect your account")]
    Challenged(String),
    #[error("your SongSelect plan does not include {0}")]
    NotAuthorized(String),
    #[error("SongSelect is rate limiting requests; wait a while before retrying")]
    RateLimited,
    #[error("not found on SongSelect")]
    NotFound,
    #[error("network problem: {0}")]
    Network(String),
    #[error("cancelled")]
    Cancelled,
    #[error("unexpected response from SongSelect: {0}")]
    Unexpected(String),
}

impl ApiError {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::SessionExpired => "sessionExpired",
            Self::Challenged(_) => "challenged",
            Self::NotAuthorized(_) => "notAuthorized",
            Self::RateLimited => "rateLimited",
            Self::NotFound => "notFound",
            Self::Network(_) => "network",
            Self::Cancelled => "cancelled",
            Self::Unexpected(_) => "unexpected",
        }
    }

    /// Errors that must pause a batch and go to the user (account safety).
    pub fn pauses_batch(&self) -> bool {
        matches!(
            self,
            Self::SessionExpired | Self::Challenged(_) | Self::RateLimited
        )
    }

    /// Errors that mean the server pushed back, so the throttle should widen.
    pub fn is_pushback(&self) -> bool {
        matches!(self, Self::Challenged(_) | Self::RateLimited)
    }
}

/// Sent to the UI as `{ kind, message }`.
impl Serialize for ApiError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("ApiError", 2)?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

impl From<BridgeError> for ApiError {
    fn from(e: BridgeError) -> Self {
        match e {
            // The session window left SongSelect: it is on the sign-in pages.
            BridgeError::NotOnSongSelect(_) => Self::SessionExpired,
            BridgeError::Timeout | BridgeError::Page(_) => Self::Network(e.to_string()),
            BridgeError::Cancelled => Self::Cancelled,
            BridgeError::NoSession | BridgeError::Eval(_) | BridgeError::InvalidReply(_) => {
                Self::Unexpected(e.to_string())
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Envelope and models

/// The standard `{ payload, isSuccess, publicStatusMessage(s) }` envelope.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Envelope<T> {
    pub payload: Option<T>,
    #[serde(default)]
    pub is_success: bool,
    #[serde(default)]
    pub public_status_message: Option<String>,
    #[serde(default)]
    pub public_status_messages: Vec<serde_json::Value>,
}

impl<T> Envelope<T> {
    fn message(&self) -> String {
        let mut parts: Vec<String> = self
            .public_status_message
            .iter()
            .filter(|m| !m.trim().is_empty())
            .cloned()
            .collect();
        for m in &self.public_status_messages {
            match m {
                serde_json::Value::String(s) if !s.trim().is_empty() => parts.push(s.clone()),
                serde_json::Value::Object(o) => {
                    if let Some(s) = o.values().find_map(|v| v.as_str()) {
                        parts.push(s.to_owned());
                    }
                }
                _ => {}
            }
        }
        truncate(&parts.join("; "), 300)
    }
}

/// `GET /api/user/GetProfileDetails` payload. The antiforgery token is
/// deliberately not modelled so it can never be logged or sent to the UI.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub signed_in: bool,
    pub subscription_level: Option<String>,
    pub sign_in_url: Option<String>,
    pub sign_out_url: Option<String>,
    // Name fields are not confirmed in a capture; shown when present.
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub display_name: Option<String>,
    pub full_name: Option<String>,
    pub organization_name: Option<String>,
    pub org_name: Option<String>,
}

impl Profile {
    pub fn person_name(&self) -> Option<String> {
        let joined = [self.first_name.as_deref(), self.last_name.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
        [
            self.display_name.clone(),
            self.full_name.clone(),
            Some(joined),
        ]
        .into_iter()
        .flatten()
        .find(|s| !s.trim().is_empty())
    }

    pub fn org_name(&self) -> Option<String> {
        [self.organization_name.clone(), self.org_name.clone()]
            .into_iter()
            .flatten()
            .find(|s| !s.trim().is_empty())
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProductExists {
    pub chords: bool,
    pub lyrics: bool,
    pub lead: bool,
    pub vocal: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchItem {
    pub title: String,
    pub song_number: String,
    pub slug: String,
    pub authors: Vec<String>,
    pub product_exists: ProductExists,
}

/// `POST /api/GetSongSearchResults` payload.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchPage {
    pub num_results: u32,
    pub page: u32,
    pub num_per_page: u32,
    pub items: Vec<SearchItem>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Author {
    pub label: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Product {
    pub exists: bool,
    pub authorized: bool,
    pub exceeded_max_unique_song_count: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Products {
    pub chords: Product,
}

/// One section of a song's lyrics, as `GetSongDetails` returns it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LyricPart {
    /// `Verse 1`, `Chorus`, `Bridge`, …
    pub part_label: String,
    /// Lines separated by ` | `.
    pub lyrics: String,
}

impl LyricPart {
    /// The section's lines. SongSelect joins them with `|`; an empty line
    /// between two bars is a deliberate gap and is kept.
    pub fn lines(&self) -> Vec<String> {
        let lines: Vec<String> = self
            .lyrics
            .split('|')
            .map(|l| l.trim().to_owned())
            .collect();
        if lines.iter().all(String::is_empty) {
            Vec::new()
        } else {
            lines
        }
    }
}

/// `GET /api/GetSongDetails` payload (the fields we use).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SongDetails {
    pub title: String,
    pub slug: String,
    pub ccli_song_number: String,
    pub default_key: Vec<String>,
    pub authors: Vec<Author>,
    pub products: Products,
    pub lyrics: Vec<LyricPart>,
}

impl SongDetails {
    /// Why chord charts cannot be downloaded for this song, if they can't.
    pub fn chords_problem(&self) -> Option<ApiError> {
        let c = &self.products.chords;
        if c.exceeded_max_unique_song_count {
            Some(ApiError::NotAuthorized(
                "more chord charts this period (unique song limit reached)".into(),
            ))
        } else if !c.exists {
            Some(ApiError::NotFound)
        } else if !c.authorized {
            Some(ApiError::NotAuthorized("chord charts".into()))
        } else {
            None
        }
    }
}

// ---------------------------------------------------------------------------
// Response classification

fn looks_like_html(res: &BridgeResponse) -> bool {
    if res.content_type.to_ascii_lowercase().contains("text/html") {
        return true;
    }
    let head: &[u8] = match &res.body {
        Body::Text(t) => t.as_bytes(),
        Body::Bytes(b) => b,
    };
    let head = &head[..head.len().min(64)];
    let s = String::from_utf8_lossy(head)
        .trim_start()
        .to_ascii_lowercase();
    s.starts_with("<!doctype") || s.starts_with("<html")
}

fn body_text(res: &BridgeResponse) -> String {
    match &res.body {
        Body::Text(t) => t.clone(),
        Body::Bytes(b) => String::from_utf8_lossy(&b[..b.len().min(4096)]).into_owned(),
    }
}

fn mentions_auth(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    [
        "sign in",
        "signed in",
        "sign-in",
        "log in",
        "logged in",
        "authenticat",
        "session",
    ]
    .iter()
    .any(|k| m.contains(k))
}

fn envelope_error<T>(env: &Envelope<T>) -> ApiError {
    let msg = env.message();
    if mentions_auth(&msg) {
        ApiError::SessionExpired
    } else if msg.is_empty() {
        ApiError::Unexpected("isSuccess was false".into())
    } else {
        ApiError::Unexpected(msg)
    }
}

/// Status-level checks shared by JSON and PDF responses.
fn check_status(res: &BridgeResponse) -> Result<(), ApiError> {
    if res.opaque_redirect {
        return Err(ApiError::SessionExpired);
    }
    match res.status {
        200..=299 => Ok(()),
        401 => Err(ApiError::SessionExpired),
        429 => Err(ApiError::RateLimited),
        403 => {
            // An envelope with a message is the API saying no; anything else
            // (HTML interstitial, bare edge rejection) is treated as a challenge.
            let text = body_text(res);
            match serde_json::from_str::<Envelope<serde_json::Value>>(&text) {
                Ok(env) if !env.message().is_empty() => Err(ApiError::NotAuthorized(env.message())),
                _ => Err(ApiError::Challenged("HTTP 403".into())),
            }
        }
        404 => Err(ApiError::NotFound),
        409 => Err(ApiError::Unexpected(
            "the antiforgery token was rejected twice".into(),
        )),
        s if looks_like_html(res) => Err(ApiError::Challenged(format!("HTTP {s} page"))),
        s => Err(ApiError::Unexpected(format!("HTTP {s}"))),
    }
}

/// Parse a JSON envelope response into its payload.
pub fn parse_json<T: DeserializeOwned>(res: &BridgeResponse) -> Result<T, ApiError> {
    check_status(res)?;
    if looks_like_html(res) {
        return Err(ApiError::Challenged(
            "got a web page instead of data".into(),
        ));
    }
    let Body::Text(text) = &res.body else {
        return Err(ApiError::Unexpected("expected text".into()));
    };
    let env: Envelope<T> = serde_json::from_str(text)
        .map_err(|e| ApiError::Unexpected(format!("could not read the response ({e})")))?;
    if !env.is_success {
        return Err(envelope_error(&env));
    }
    env.payload
        .ok_or_else(|| ApiError::Unexpected("response had no payload".into()))
}

/// Check that a response is a PDF and take its bytes.
pub fn parse_pdf(res: BridgeResponse) -> Result<Vec<u8>, ApiError> {
    check_status(&res)?;
    let bytes = match res.body {
        Body::Bytes(b) => b,
        Body::Text(_) => return Err(ApiError::Unexpected("expected bytes".into())),
    };
    if bytes.starts_with(b"%PDF-") {
        return Ok(bytes);
    }
    let probe = BridgeResponse {
        body: Body::Bytes(bytes),
        ..res
    };
    if looks_like_html(&probe) {
        return Err(ApiError::Challenged(
            "got a web page instead of a PDF".into(),
        ));
    }
    let text = body_text(&probe);
    match serde_json::from_str::<Envelope<serde_json::Value>>(&text) {
        Ok(env) if !env.is_success => Err(envelope_error(&env)),
        _ => Err(ApiError::Unexpected("the download was not a PDF".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEARCH: &str = include_str!("fixtures/search.json");
    const DETAILS: &str = include_str!("fixtures/song_details.json");

    fn res(status: u16, ct: &str, body: Body) -> BridgeResponse {
        BridgeResponse {
            status,
            redirected: false,
            opaque_redirect: false,
            final_url: String::new(),
            content_type: ct.into(),
            body,
            token_source: None,
            elapsed_ms: None,
        }
    }

    fn json(status: u16, body: &str) -> BridgeResponse {
        res(
            status,
            "application/json; charset=utf-8",
            Body::Text(body.into()),
        )
    }

    #[test]
    fn parses_search_fixture() {
        let page: SearchPage = parse_json(&json(200, SEARCH)).unwrap();
        assert_eq!(page.num_results, 1053);
        assert_eq!(page.page, 1);
        assert_eq!(page.items.len(), 10);
        let first = &page.items[0];
        assert_eq!(first.title, "This Is Amazing Grace");
        assert_eq!(first.song_number, "6333821");
        assert_eq!(first.slug, "this-is-amazing-grace");
        assert_eq!(first.authors.len(), 3);
        assert!(first.product_exists.chords);
        assert!(!page.items[3].product_exists.chords);
    }

    #[test]
    fn parses_details_fixture() {
        let d: SongDetails = parse_json(&json(200, DETAILS)).unwrap();
        assert_eq!(d.title, "No One");
        assert_eq!(d.slug, "no-one");
        assert_eq!(d.ccli_song_number, "7188354");
        assert_eq!(d.default_key, vec!["D".to_owned()]);
        assert_eq!(d.authors[0].label, "Chandler Moore");
        assert!(d.products.chords.authorized);
        assert_eq!(d.chords_problem(), None);
        assert_eq!(d.lyrics[0].part_label, "Verse 1");
    }

    #[test]
    fn splits_lyric_lines() {
        let part = |s: &str| LyricPart {
            part_label: "Verse".into(),
            lyrics: s.into(),
        };
        assert_eq!(
            part("Yahweh | Yahweh | Holy is Your Name").lines(),
            vec!["Yahweh", "Yahweh", "Holy is Your Name"]
        );
        assert_eq!(part("One |  | Two").lines(), vec!["One", "", "Two"]);
        assert!(part("  ").lines().is_empty());
    }

    #[test]
    fn profile_ignores_the_token() {
        let body = r#"{"payload":{"signedIn":true,"subscriptionLevel":"Advanced",
            "antiForgeryToken":"secret","userId":1,"chordPreferences":{"style":"Standard"}},
            "isSuccess":true}"#;
        let p: Profile = parse_json(&json(200, body)).unwrap();
        assert!(p.signed_in);
        assert_eq!(p.subscription_level.as_deref(), Some("Advanced"));
        assert!(!serde_json::to_string(&p).unwrap().contains("secret"));
        assert_eq!(p.person_name(), None);
    }

    #[test]
    fn profile_names() {
        let p = Profile {
            first_name: Some("Ann".into()),
            last_name: Some("Lee".into()),
            org_name: Some("  ".into()),
            organization_name: Some("Grace Church".into()),
            ..Default::default()
        };
        assert_eq!(p.person_name().as_deref(), Some("Ann Lee"));
        assert_eq!(p.org_name().as_deref(), Some("Grace Church"));
    }

    #[test]
    fn unauthorized_chords() {
        let mut d: SongDetails = parse_json(&json(200, DETAILS)).unwrap();
        d.products.chords.authorized = false;
        assert!(matches!(
            d.chords_problem(),
            Some(ApiError::NotAuthorized(_))
        ));
        d.products.chords.exceeded_max_unique_song_count = true;
        assert!(
            matches!(d.chords_problem(), Some(ApiError::NotAuthorized(m)) if m.contains("limit"))
        );
    }

    #[test]
    fn opaque_redirect_is_session_expired() {
        let mut r = json(0, "");
        r.opaque_redirect = true;
        assert_eq!(
            parse_json::<Profile>(&r).unwrap_err(),
            ApiError::SessionExpired
        );
    }

    #[test]
    fn status_mapping() {
        let e = |s, body: &str| parse_json::<Profile>(&json(s, body)).unwrap_err();
        assert_eq!(e(401, ""), ApiError::SessionExpired);
        assert_eq!(e(429, ""), ApiError::RateLimited);
        assert_eq!(e(404, ""), ApiError::NotFound);
        // The fast, non-envelope 403 seen when `slug` is missing.
        assert!(matches!(
            e(403, r#"{"error":"x"}"#),
            ApiError::Challenged(_)
        ));
        assert!(matches!(
            e(403, r#"{"isSuccess":false,"publicStatusMessage":"Not on your plan"}"#),
            ApiError::NotAuthorized(m) if m == "Not on your plan"
        ));
        assert!(matches!(e(500, "oops"), ApiError::Unexpected(_)));
    }

    #[test]
    fn html_where_json_expected_is_a_challenge() {
        let page = res(
            200,
            "text/html",
            Body::Text("<!DOCTYPE html><title>Just a moment...</title>".into()),
        );
        assert!(matches!(
            parse_json::<Profile>(&page),
            Err(ApiError::Challenged(_))
        ));
        let cf = res(503, "", Body::Text("<html>cf</html>".into()));
        assert!(matches!(
            parse_json::<Profile>(&cf),
            Err(ApiError::Challenged(_))
        ));
    }

    #[test]
    fn envelope_failures() {
        let auth = r#"{"payload":null,"isSuccess":false,"publicStatusMessage":"Please sign in to continue"}"#;
        assert_eq!(
            parse_json::<Profile>(&json(200, auth)).unwrap_err(),
            ApiError::SessionExpired
        );
        let other =
            r#"{"payload":null,"isSuccess":false,"publicStatusMessages":["Song unavailable"]}"#;
        assert_eq!(
            parse_json::<Profile>(&json(200, other)).unwrap_err(),
            ApiError::Unexpected("Song unavailable".into())
        );
        let no_payload = r#"{"isSuccess":true}"#;
        assert!(matches!(
            parse_json::<Profile>(&json(200, no_payload)),
            Err(ApiError::Unexpected(_))
        ));
        assert!(matches!(
            parse_json::<Profile>(&json(200, "not json")),
            Err(ApiError::Unexpected(_))
        ));
    }

    #[test]
    fn pdf_checks_magic_bytes() {
        let ok = res(
            200,
            "application/pdf",
            Body::Bytes(b"%PDF-1.4 ...".to_vec()),
        );
        assert_eq!(parse_pdf(ok).unwrap(), b"%PDF-1.4 ...");
        let html = res(200, "", Body::Bytes(b"<!DOCTYPE html><p>".to_vec()));
        assert!(matches!(parse_pdf(html), Err(ApiError::Challenged(_))));
        let env = res(
            200,
            "application/json",
            Body::Bytes(br#"{"isSuccess":false,"publicStatusMessage":"Sign in"}"#.to_vec()),
        );
        assert_eq!(parse_pdf(env).unwrap_err(), ApiError::SessionExpired);
        let junk = res(200, "application/octet-stream", Body::Bytes(vec![0, 1, 2]));
        assert!(matches!(parse_pdf(junk), Err(ApiError::Unexpected(_))));
        let mut expired = res(0, "", Body::Bytes(vec![]));
        expired.opaque_redirect = true;
        assert_eq!(parse_pdf(expired).unwrap_err(), ApiError::SessionExpired);
    }

    #[test]
    fn bridge_errors_map() {
        assert_eq!(
            ApiError::from(BridgeError::NotOnSongSelect("x".into())),
            ApiError::SessionExpired
        );
        assert!(matches!(
            ApiError::from(BridgeError::Timeout),
            ApiError::Network(_)
        ));
        assert_eq!(ApiError::from(BridgeError::Cancelled), ApiError::Cancelled);
    }

    #[test]
    fn error_serializes_with_kind() {
        let v = serde_json::to_value(ApiError::RateLimited).unwrap();
        assert_eq!(v["kind"], "rateLimited");
        assert!(v["message"].as_str().unwrap().contains("rate"));
        assert!(ApiError::RateLimited.pauses_batch());
        assert!(!ApiError::NotFound.pauses_batch());
    }
}
