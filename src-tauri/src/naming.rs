//! Output folder and file naming (`03` §1).
//!
//! Files: `NN - <Title> - [<CCLI number>] (<Key>).pdf` (the number is
//! optional), or `NN.k - …` when a row has several keys.
//! Folder: `<YYYY-MM-DD>[ - <setlist name>]`.

use std::path::{Path, PathBuf};

use chrono::{Datelike, Days, NaiveDate};

/// Longest title (in characters) kept in a file name.
pub const MAX_TITLE_CHARS: usize = 100;
/// Longest setlist name (in characters) kept in a folder name.
pub const MAX_SETLIST_NAME_CHARS: usize = 80;

const WINDOWS_RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Digits used for row numbers: 2, or 3 when there are more than 99 rows.
pub fn pad_width(total_rows: usize) -> usize {
    if total_rows > 99 { 3 } else { 2 }
}

/// The number prefix for one file: `03`, or `03.2` for the second key of row 3.
///
/// `row` and `key_index` are zero-based.
pub fn number_prefix(row: usize, total_rows: usize, key_index: usize, key_count: usize) -> String {
    let n = format!("{:0width$}", row + 1, width = pad_width(total_rows));
    if key_count > 1 {
        format!("{n}.{}", key_index + 1)
    } else {
        n
    }
}

/// Make a string safe as one path component on Windows and macOS.
///
/// Path separators and `:`/`|` become `-`, `"` becomes `'`, other characters
/// Windows forbids are dropped, whitespace is collapsed, trailing dots and
/// spaces are trimmed, and the result is capped at `max_chars`. Reserved
/// Windows device names get a trailing `_`. Returns `None` if nothing is left.
pub fn sanitize_component(input: &str, max_chars: usize) -> Option<String> {
    let mapped: String = input
        .chars()
        .filter_map(|c| match c {
            '/' | '\\' | ':' | '|' => Some('-'),
            '"' => Some('\''),
            '<' | '>' | '?' | '*' => None,
            c if c.is_control() => Some(' '),
            c => Some(c),
        })
        .collect();
    let collapsed = mapped.split_whitespace().collect::<Vec<_>>().join(" ");
    let capped: String = collapsed.chars().take(max_chars).collect();
    let trimmed = capped
        .trim_start_matches([' ', '.'])
        .trim_end_matches([' ', '.']);
    if trimmed.is_empty() {
        return None;
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed);
    if WINDOWS_RESERVED
        .iter()
        .any(|r| r.eq_ignore_ascii_case(stem))
    {
        return Some(format!("{trimmed}_"));
    }
    Some(trimmed.to_owned())
}

/// `NN - <Title> (<Key>).pdf`, or `NN - <Title> - [<CCLI number>] (<Key>).pdf`
/// when `ccli_number` is given (non-digits are dropped from it).
pub fn file_name(
    row: usize,
    total_rows: usize,
    key_index: usize,
    key_count: usize,
    title: &str,
    key: &str,
    ccli_number: Option<&str>,
) -> String {
    let title = sanitize_component(title, MAX_TITLE_CHARS).unwrap_or_else(|| "Untitled".into());
    let key = sanitize_component(key, 8).unwrap_or_default();
    let prefix = number_prefix(row, total_rows, key_index, key_count);
    let number: String = ccli_number
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_digit)
        .take(12)
        .collect();
    if number.is_empty() {
        format!("{prefix} - {title} ({key}).pdf")
    } else {
        format!("{prefix} - {title} - [{number}] ({key}).pdf")
    }
}

/// `<YYYY-MM-DD>[ - <name>]`.
pub fn folder_name(date: NaiveDate, setlist_name: Option<&str>) -> String {
    let date = date.format("%Y-%m-%d");
    match setlist_name.and_then(|n| sanitize_component(n, MAX_SETLIST_NAME_CHARS)) {
        Some(name) => format!("{date} - {name}"),
        None => date.to_string(),
    }
}

/// The next Sunday strictly after `today` (a Sunday maps to the following week).
pub fn next_sunday(today: NaiveDate) -> NaiveDate {
    let days_from_sunday = today.weekday().num_days_from_sunday() as u64;
    today + Days::new(7 - days_from_sunday)
}

/// Parse a `YYYY-MM-DD` date as typed in the UI.
pub fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok()
}

/// The output directory for a run.
pub fn output_dir(base: &Path, date: NaiveDate, setlist_name: Option<&str>) -> PathBuf {
    base.join(folder_name(date, setlist_name))
}

/// Skip-existing: a non-empty file already sits at `path`.
pub fn already_downloaded(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    #[test]
    fn pads_two_or_three_digits() {
        assert_eq!(number_prefix(0, 5, 0, 1), "01");
        assert_eq!(number_prefix(9, 99, 0, 1), "10");
        assert_eq!(number_prefix(0, 100, 0, 1), "001");
        assert_eq!(number_prefix(2, 5, 1, 2), "03.2");
    }

    #[test]
    fn builds_file_names() {
        assert_eq!(
            file_name(0, 4, 0, 1, "Way Maker", "E", None),
            "01 - Way Maker (E).pdf"
        );
        assert_eq!(
            file_name(1, 4, 0, 2, "Goodness of God", "Ab", None),
            "02.1 - Goodness of God (Ab).pdf"
        );
        assert_eq!(
            file_name(1, 4, 1, 2, "Goodness of God", "C#m", None),
            "02.2 - Goodness of God (C#m).pdf"
        );
    }

    #[test]
    fn ccli_number_goes_before_the_key() {
        assert_eq!(
            file_name(1, 4, 0, 2, "Goodness of God", "E", Some("7117726")),
            "02.1 - Goodness of God - [7117726] (E).pdf"
        );
        assert_eq!(
            file_name(0, 1, 0, 1, "Song", "Numbers", Some(" 12/34 ")),
            "01 - Song - [1234] (Numbers).pdf"
        );
        // Nothing usable: left out.
        assert_eq!(
            file_name(0, 1, 0, 1, "Song", "G", Some("  ")),
            "01 - Song (G).pdf"
        );
    }

    #[test]
    fn sanitizes_forbidden_characters() {
        assert_eq!(
            sanitize_component(r#"What a "Beautiful" Name: Live/Acoustic?"#, 100).unwrap(),
            "What a 'Beautiful' Name- Live-Acoustic"
        );
        assert_eq!(sanitize_component("a\\b|c<d>e*f", 100).unwrap(), "a-b-cdef");
        assert_eq!(
            sanitize_component("  tabs\tand\nnewlines  ", 100).unwrap(),
            "tabs and newlines"
        );
    }

    #[test]
    fn trims_dots_and_spaces() {
        assert_eq!(sanitize_component("Amen... ", 100).unwrap(), "Amen");
        assert_eq!(sanitize_component("..hidden", 100).unwrap(), "hidden");
        assert_eq!(sanitize_component(" ?* ", 100), None);
    }

    #[test]
    fn guards_reserved_names() {
        assert_eq!(sanitize_component("con", 100).unwrap(), "con_");
        assert_eq!(sanitize_component("LPT1.txt", 100).unwrap(), "LPT1.txt_");
        assert_eq!(sanitize_component("Console", 100).unwrap(), "Console");
    }

    #[test]
    fn caps_length_on_char_boundaries() {
        let long = "é".repeat(150);
        let s = sanitize_component(&long, MAX_TITLE_CHARS).unwrap();
        assert_eq!(s.chars().count(), MAX_TITLE_CHARS);
        // The cap applies before trimming, so no trailing space survives.
        assert_eq!(sanitize_component("abc def", 4).unwrap(), "abc");
    }

    #[test]
    fn empty_title_becomes_untitled() {
        assert_eq!(
            file_name(0, 1, 0, 1, "???", "G", None),
            "01 - Untitled (G).pdf"
        );
    }

    #[test]
    fn folder_names() {
        let d = date("2026-12-13");
        assert_eq!(folder_name(d, None), "2026-12-13");
        assert_eq!(folder_name(d, Some("  ")), "2026-12-13");
        assert_eq!(
            folder_name(d, Some("Carols / Evening")),
            "2026-12-13 - Carols - Evening"
        );
    }

    #[test]
    fn next_sunday_is_strictly_after_today() {
        assert_eq!(next_sunday(date("2026-12-07")), date("2026-12-13")); // Monday
        assert_eq!(next_sunday(date("2026-12-12")), date("2026-12-13")); // Saturday
        assert_eq!(next_sunday(date("2026-12-13")), date("2026-12-20")); // Sunday
    }

    #[test]
    fn parses_dates() {
        assert!(parse_date(" 2026-12-13 ").is_some());
        assert!(parse_date("13/12/2026").is_none());
        assert!(parse_date("2026-02-30").is_none());
    }

    #[test]
    fn skip_existing_needs_a_non_empty_file() {
        let dir = std::env::temp_dir().join(format!("ccli-naming-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("01 - X (G).pdf");
        assert!(!already_downloaded(&f));
        std::fs::write(&f, b"").unwrap();
        assert!(!already_downloaded(&f));
        std::fs::write(&f, b"%PDF-1.4").unwrap();
        assert!(already_downloaded(&f));
        assert!(!already_downloaded(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
