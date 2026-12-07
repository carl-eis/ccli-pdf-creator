//! Chart options → `GetSongChordsPdf` query parameters (`02` §5, §10.5).
//!
//! The UI only ever sends these typed options; the `css` parameter is built
//! here, so no raw CSS crosses the IPC boundary.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum ChartStyle {
    #[default]
    Standard,
    /// Nashville numbers.
    Number,
    DoReMiFixed,
    DoReMiMovable,
}

impl ChartStyle {
    pub fn as_param(self) -> &'static str {
        match self {
            Self::Standard => "Standard",
            Self::Number => "Number",
            Self::DoReMiFixed => "DoReMiFixed",
            Self::DoReMiMovable => "DoReMiMovable",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FontFamily {
    #[default]
    SansSerif,
    Serif,
    Monospace,
    Handwriting,
}

impl FontFamily {
    fn stack(self) -> &'static str {
        match self {
            Self::SansSerif => "'Open Sans', 'Verdana', sans-serif",
            Self::Serif => "'Playfair', 'Garamond', serif",
            Self::Monospace => "'Roboto Mono', 'Courier New', monospace",
            Self::Handwriting => "'Comic Neue', 'Brush Script MT', cursive",
        }
    }

    fn import_url(self) -> &'static str {
        match self {
            Self::SansSerif => {
                "https://fonts.googleapis.com/css2?family=Open+Sans:ital,wght@0,400;0,700;1,400;1,700&display=swap"
            }
            Self::Serif => {
                "https://fonts.googleapis.com/css2?family=Playfair:ital,wght@0,400;0,700;1,400;1,700&display=swap"
            }
            Self::Monospace => {
                "https://fonts.googleapis.com/css2?family=Roboto+Mono:ital,wght@0,400;0,700;1,400;1,700&display=swap"
            }
            Self::Handwriting => {
                "https://fonts.googleapis.com/css2?family=Comic+Neue:ital,wght@0,400;0,700;1,400;1,700&display=swap"
            }
        }
    }
}

pub const DEFAULT_FONT_SIZE: u8 = 16;
pub const MIN_FONT_SIZE: u8 = 8;
pub const MAX_FONT_SIZE: u8 = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChartOptions {
    pub style: ChartStyle,
    /// 1 or 2.
    pub columns: u8,
    pub font_family: FontFamily,
    /// Pixels; SongSelect's default is 16.
    pub font_size: u8,
}

impl Default for ChartOptions {
    fn default() -> Self {
        Self {
            style: ChartStyle::Standard,
            columns: 1,
            font_family: FontFamily::SansSerif,
            font_size: DEFAULT_FONT_SIZE,
        }
    }
}

impl ChartOptions {
    /// Clamp values into what the site accepts.
    pub fn normalized(self) -> Self {
        Self {
            columns: if self.columns >= 2 { 2 } else { 1 },
            font_size: self.font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE),
            ..self
        }
    }

    /// The `<style>` block the site's `buildCss` would produce for these
    /// options: black text, transparent highlights, one family and size.
    pub fn css(&self) -> String {
        let o = self.normalized();
        let scale = f64::from(o.font_size) / 16.0;
        let family = o.font_family.stack();
        let rule = |class: &str, extra: &str| {
            format!(
                ".{class}{{font-size: 1.000em !important; color: #000000 !important;{extra} \
                 background-color: rgba(0,0,0,0) !important; font-family: {family} !important;}}"
            )
        };
        [
            "<style>".to_owned(),
            format!("@import url('{}');", o.font_family.import_url()),
            format!("body{{font-size: {scale:.3}em;}}"),
            rule("cproComment", ""),
            rule("cproSongLine", ""),
            rule("chord", " line-height: 1em;"),
            rule("cproDirection", ""),
            "</style>".to_owned(),
        ]
        .join("\n")
    }

    /// Query parameters for `GetSongChordsPdf`, minus `songNumber` and `key`.
    pub fn pdf_params(&self) -> Vec<(&'static str, String)> {
        let o = self.normalized();
        vec![
            ("style", o.style.as_param().to_owned()),
            ("columns", o.columns.to_string()),
            ("activityType", "downloaded".to_owned()),
            ("enableFontCustomization", "1".to_owned()),
            ("css", o.css()),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_css_matches_the_captured_defaults() {
        let css = ChartOptions::default().css();
        assert!(css.starts_with("<style>"));
        assert!(css.ends_with("</style>"));
        assert!(css.contains("family=Open+Sans"));
        assert!(css.contains("body{font-size: 1.000em;}"));
        assert!(css.contains("'Open Sans', 'Verdana', sans-serif"));
        assert!(!css.contains("undefined"));
        for class in [
            ".cproComment{",
            ".cproSongLine{",
            ".chord{",
            ".cproDirection{",
        ] {
            assert!(css.contains(class), "{class}");
        }
    }

    #[test]
    fn size_and_family_feed_the_css() {
        let o = ChartOptions {
            font_size: 20,
            font_family: FontFamily::Monospace,
            ..Default::default()
        };
        let css = o.css();
        assert!(css.contains("body{font-size: 1.250em;}"));
        assert!(css.contains("'Roboto Mono'"));
        assert!(css.contains("family=Roboto+Mono"));
    }

    #[test]
    fn values_are_clamped() {
        let o = ChartOptions {
            columns: 7,
            font_size: 200,
            ..Default::default()
        }
        .normalized();
        assert_eq!((o.columns, o.font_size), (2, MAX_FONT_SIZE));
        let o = ChartOptions {
            columns: 0,
            font_size: 1,
            ..Default::default()
        }
        .normalized();
        assert_eq!((o.columns, o.font_size), (1, MIN_FONT_SIZE));
    }

    #[test]
    fn pdf_params() {
        let p = ChartOptions {
            style: ChartStyle::Number,
            columns: 2,
            ..Default::default()
        }
        .pdf_params();
        let get = |k: &str| p.iter().find(|(n, _)| *n == k).map(|(_, v)| v.as_str());
        assert_eq!(get("style"), Some("Number"));
        assert_eq!(get("columns"), Some("2"));
        assert_eq!(get("activityType"), Some("downloaded"));
        assert_eq!(get("enableFontCustomization"), Some("1"));
        assert!(get("css").unwrap().starts_with("<style>"));
    }

    #[test]
    fn deserializes_partial_options_from_the_ui() {
        let o: ChartOptions =
            serde_json::from_str(r#"{"style":"DoReMiMovable","fontFamily":"serif"}"#).unwrap();
        assert_eq!(o.style, ChartStyle::DoReMiMovable);
        assert_eq!(o.font_family, FontFamily::Serif);
        assert_eq!(o.columns, 1);
        assert_eq!(o.font_size, 16);
    }
}
