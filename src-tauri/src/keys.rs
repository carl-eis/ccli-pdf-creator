//! Key strings accepted by SongSelect's transpose picker (`02` §10.4).

/// Major keys, in the site's picker order.
pub const MAJOR: [&str; 14] = [
    "Ab", "A", "Bb", "B", "C", "C#", "Db", "D", "Eb", "E", "F", "F#", "Gb", "G",
];

/// Minor keys, in the site's picker order.
pub const MINOR: [&str; 14] = [
    "Abm", "Am", "Bbm", "Bm", "Cm", "C#m", "Dm", "D#m", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m",
];

/// The site's fallback when a song has no default key.
pub const FALLBACK: &str = "A";

/// The setlist "key" that asks for a Nashville number chart. Numbers don't
/// depend on the key, so the chart is requested in the song's original key.
/// Also the file-name label: `… (Numbers).pdf`.
pub const NASHVILLE: &str = "Numbers";

/// One chart to download for a song: a key, or the Nashville number chart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choice {
    Key(&'static str),
    Nashville,
}

impl Choice {
    /// Parse what the UI sent: a key in any spelling, or [`NASHVILLE`].
    pub fn parse(input: &str) -> Option<Self> {
        if input.trim().eq_ignore_ascii_case(NASHVILLE) {
            Some(Self::Nashville)
        } else {
            normalize(input).map(Self::Key)
        }
    }

    /// What the file name shows: `E`, or `Numbers`.
    pub fn label(self) -> &'static str {
        match self {
            Self::Key(k) => k,
            Self::Nashville => NASHVILLE,
        }
    }
}

pub fn is_minor(key: &str) -> bool {
    key.ends_with('m')
}

/// The list the picker offers for a song: minor if its default key is minor.
pub fn keys_for(default_key: Option<&str>) -> &'static [&'static str] {
    match default_key {
        Some(k) if is_minor(k) => &MINOR,
        _ => &MAJOR,
    }
}

/// Normalise user or server input to one of the accepted key strings.
///
/// Accepts any case, `♯`/`♭`, and `min`/`minor` suffixes. Returns `None` for
/// strings SongSelect does not offer (e.g. `A#`, `Cb`).
pub fn normalize(input: &str) -> Option<&'static str> {
    let s: String = input
        .trim()
        .replace('♯', "#")
        .replace('♭', "b")
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let mut chars = s.chars();
    let root = chars.next()?.to_ascii_uppercase();
    if !('A'..='G').contains(&root) {
        return None;
    }
    let rest: String = chars.collect();
    let (accidental, quality) = match rest.chars().next() {
        Some('#') => ("#", &rest[1..]),
        Some('b') | Some('B') => ("b", &rest[1..]),
        _ => ("", rest.as_str()),
    };
    let minor = match quality.to_ascii_lowercase().as_str() {
        "" | "maj" | "major" => false,
        "m" | "min" | "minor" => true,
        _ => return None,
    };
    let candidate = format!("{root}{accidental}{}", if minor { "m" } else { "" });
    let list: &[&'static str] = if minor { &MINOR } else { &MAJOR };
    list.iter().copied().find(|k| *k == candidate)
}

/// The default key to pre-select for a song, from `GetSongDetails.defaultKey`.
pub fn default_key(default_keys: &[String]) -> &'static str {
    default_keys
        .iter()
        .find_map(|k| normalize(k))
        .unwrap_or(FALLBACK)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_case_and_symbols() {
        assert_eq!(normalize("d"), Some("D"));
        assert_eq!(normalize(" bb "), Some("Bb"));
        assert_eq!(normalize("F♯"), Some("F#"));
        assert_eq!(normalize("e♭"), Some("Eb"));
        assert_eq!(normalize("c#m"), Some("C#m"));
        assert_eq!(normalize("A min"), Some("Am"));
        assert_eq!(normalize("Ebminor"), Some("Ebm"));
        assert_eq!(normalize("G major"), Some("G"));
        assert_eq!(normalize("B"), Some("B"));
        assert_eq!(normalize("bm"), Some("Bm"));
    }

    #[test]
    fn rejects_keys_the_site_does_not_offer() {
        for k in ["A#", "Cb", "E#", "D#", "G#", "H", "", "Dsus", "Abm7"] {
            assert_eq!(normalize(k), None, "{k}");
        }
    }

    #[test]
    fn every_listed_key_round_trips() {
        for k in MAJOR.iter().chain(MINOR.iter()) {
            assert_eq!(normalize(k), Some(*k));
            assert_eq!(normalize(&k.to_lowercase()), Some(*k));
        }
    }

    #[test]
    fn picks_list_by_default_key() {
        assert_eq!(keys_for(Some("Em")), &MINOR);
        assert_eq!(keys_for(Some("E")), &MAJOR);
        assert_eq!(keys_for(None), &MAJOR);
    }

    #[test]
    fn parses_choices() {
        assert_eq!(Choice::parse("e"), Some(Choice::Key("E")));
        assert_eq!(Choice::parse("Numbers"), Some(Choice::Nashville));
        assert_eq!(Choice::parse(" numbers "), Some(Choice::Nashville));
        assert_eq!(Choice::parse("A#"), None);
        assert_eq!(Choice::Nashville.label(), "Numbers");
        assert_eq!(Choice::Key("Bb").label(), "Bb");
    }

    #[test]
    fn default_key_falls_back() {
        assert_eq!(default_key(&["D".into()]), "D");
        assert_eq!(default_key(&["??".into(), "bm".into()]), "Bm");
        assert_eq!(default_key(&[]), FALLBACK);
    }
}
