//! The app's local SQLite database: song facts cached by CCLI number, the
//! user's settings, saved set lists and a short activity log.
//!
//! Only facts about a song are cached (title, slug, authors, original key).
//! Lyrics, chord charts and PDFs are never stored, and nothing that depends
//! on the account (whether the plan allows chords) is cached: that is always
//! asked live. The log never holds query strings, bodies, cookies or tokens.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};

/// Log rows kept; older ones are dropped as new ones arrive.
const LOG_LIMIT: i64 = 2000;
/// The settings the UI may store (`src/settings.ts`).
const SETTING_KEYS: &[&str] = &[
    "outputFolder",
    "chartDefaults",
    "includeCcliNumber",
    "theme",
];
const MAX_NAME: usize = 200;
const MAX_ITEMS: usize = 500;
const MAX_TEXT: usize = 500;

pub const FILE: &str = "ccli-downloader.sqlite3";
/// Where `tauri-plugin-store` kept settings before this database existed.
const LEGACY_SETTINGS: &str = "settings.json";

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
}

impl Serialize for DbError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

type Result<T, E = DbError> = std::result::Result<T, E>;

pub struct Db(Mutex<Connection>);

const MIGRATIONS: &[&str] = &[
    // 1: first schema.
    "
    CREATE TABLE songs (
        ccli_number TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        slug        TEXT NOT NULL,
        authors     TEXT NOT NULL,      -- JSON array of strings
        default_key TEXT NOT NULL,      -- SongSelect's defaultKey, as sent
        fetched_at  INTEGER NOT NULL    -- ms since the epoch
    );
    CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL             -- JSON
    );
    CREATE TABLE meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE setlists (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        name         TEXT NOT NULL,
        service_date TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
    );
    CREATE TABLE setlist_items (
        setlist_id  INTEGER NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
        position    INTEGER NOT NULL,
        input       TEXT NOT NULL,
        ccli_number TEXT,
        slug        TEXT,
        title       TEXT,
        keys        TEXT NOT NULL,      -- JSON array of strings
        options     TEXT,               -- JSON, the row's own chart options
        PRIMARY KEY (setlist_id, position)
    );
    CREATE TABLE logs (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        at      INTEGER NOT NULL,
        level   TEXT NOT NULL,
        source  TEXT NOT NULL,
        message TEXT NOT NULL
    );
    ",
];

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn clip(s: &str, max: usize) -> String {
    let s = s.trim();
    match s.char_indices().nth(max) {
        Some((i, _)) => s[..i].to_owned(),
        None => s.to_owned(),
    }
}

impl Db {
    /// Open (or create) the database file and bring its schema up to date.
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self::init(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        let mut conn = conn;
        migrate(&mut conn)?;
        Ok(Self(Mutex::new(conn)))
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ---- Song facts.

    pub fn cached_song(&self, ccli_number: &str) -> Result<Option<CachedSong>> {
        Ok(self
            .conn()
            .query_row(
                "SELECT ccli_number, title, slug, authors, default_key, fetched_at
                 FROM songs WHERE ccli_number = ?1",
                [ccli_number],
                CachedSong::from_row,
            )
            .optional()?)
    }

    pub fn put_song(&self, s: &CachedSong) -> Result<()> {
        self.conn().execute(
            "INSERT INTO songs (ccli_number, title, slug, authors, default_key, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(ccli_number) DO UPDATE SET
               title = excluded.title, slug = excluded.slug,
               authors = excluded.authors, default_key = excluded.default_key,
               fetched_at = excluded.fetched_at",
            params![
                s.ccli_number,
                s.title,
                s.slug,
                serde_json::to_string(&s.authors).unwrap_or_else(|_| "[]".into()),
                s.default_key,
                s.fetched_at,
            ],
        )?;
        Ok(())
    }

    // ---- Settings.

    pub fn settings(&self) -> Result<serde_json::Map<String, serde_json::Value>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = serde_json::Map::new();
        for row in rows {
            let (k, v) = row?;
            if let Ok(v) = serde_json::from_str(&v) {
                out.insert(k, v);
            }
        }
        Ok(out)
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        if !SETTING_KEYS.contains(&key) {
            return Err(DbError::Invalid(format!("unknown setting {key:?}")));
        }
        self.conn().execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value.to_string()],
        )?;
        Ok(())
    }

    /// Copy settings from the old `settings.json` once, the first time the
    /// database is opened. Returns how many were copied.
    pub fn import_legacy_settings(&self, json: Option<&str>) -> Result<usize> {
        let done: Option<String> = self
            .conn()
            .query_row(
                "SELECT value FROM meta WHERE key = 'legacySettingsImported'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if done.is_some() {
            return Ok(0);
        }
        let mut n = 0;
        if let Some(serde_json::Value::Object(map)) =
            json.and_then(|j| serde_json::from_str::<serde_json::Value>(j).ok())
        {
            let have = self.settings()?;
            for (k, v) in &map {
                if SETTING_KEYS.contains(&k.as_str()) && !have.contains_key(k) {
                    self.set_setting(k, v)?;
                    n += 1;
                }
            }
        }
        self.conn().execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES ('legacySettingsImported', '1')",
            [],
        )?;
        Ok(n)
    }

    // ---- Set lists.

    pub fn list_setlists(&self) -> Result<Vec<SetlistSummary>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, name, service_date, created_at, updated_at FROM setlists
             ORDER BY service_date DESC, updated_at DESC",
        )?;
        let mut lists = stmt
            .query_map([], |r| {
                Ok(SetlistSummary {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    service_date: r.get(2)?,
                    created_at: r.get(3)?,
                    updated_at: r.get(4)?,
                    titles: Vec::new(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut titles = conn.prepare(
            "SELECT COALESCE(NULLIF(title, ''), input) FROM setlist_items
             WHERE setlist_id = ?1 ORDER BY position",
        )?;
        for l in &mut lists {
            l.titles = titles
                .query_map([l.id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
        }
        Ok(lists)
    }

    /// Save a set list: update `id` if it exists, otherwise create one.
    pub fn save_setlist(&self, input: &SetlistInput) -> Result<i64> {
        if input.items.len() > MAX_ITEMS {
            return Err(DbError::Invalid("too many songs in the set list".into()));
        }
        let now = now_ms();
        let name = clip(&input.name, MAX_NAME);
        let date = clip(&input.service_date, 20);
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let existing = match input.id {
            Some(id) => tx
                .query_row("SELECT id FROM setlists WHERE id = ?1", [id], |r| r.get(0))
                .optional()?,
            None => None,
        };
        let id: i64 = match existing {
            Some(id) => {
                tx.execute(
                    "UPDATE setlists SET name = ?2, service_date = ?3, updated_at = ?4 WHERE id = ?1",
                    params![id, name, date, now],
                )?;
                tx.execute("DELETE FROM setlist_items WHERE setlist_id = ?1", [id])?;
                id
            }
            None => {
                tx.execute(
                    "INSERT INTO setlists (name, service_date, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?3)",
                    params![name, date, now],
                )?;
                tx.last_insert_rowid()
            }
        };
        for (pos, it) in input.items.iter().enumerate() {
            let keys: Vec<String> = it.keys.iter().take(20).map(|k| clip(k, 20)).collect();
            tx.execute(
                "INSERT INTO setlist_items
                   (setlist_id, position, input, ccli_number, slug, title, keys, options)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    id,
                    pos as i64,
                    clip(&it.input, MAX_TEXT),
                    it.song_number.as_deref().map(|s| clip(s, 20)),
                    it.slug.as_deref().map(|s| clip(s, MAX_TEXT)),
                    it.title.as_deref().map(|s| clip(s, MAX_TEXT)),
                    serde_json::to_string(&keys).unwrap_or_else(|_| "[]".into()),
                    it.options.as_ref().map(|o| o.to_string()),
                ],
            )?;
        }
        tx.commit()?;
        Ok(id)
    }

    pub fn load_setlist(&self, id: i64) -> Result<Option<(SetlistSummary, Vec<SavedItem>)>> {
        let summary = self.list_setlists()?.into_iter().find(|l| l.id == id);
        let Some(summary) = summary else {
            return Ok(None);
        };
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT input, ccli_number, slug, title, keys, options FROM setlist_items
             WHERE setlist_id = ?1 ORDER BY position",
        )?;
        let items = stmt
            .query_map([id], |r| {
                let keys: String = r.get(4)?;
                let options: Option<String> = r.get(5)?;
                Ok(SavedItem {
                    input: r.get(0)?,
                    song_number: r.get(1)?,
                    slug: r.get(2)?,
                    title: r.get(3)?,
                    keys: serde_json::from_str(&keys).unwrap_or_default(),
                    options: options.and_then(|o| serde_json::from_str(&o).ok()),
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Some((summary, items)))
    }

    pub fn delete_setlist(&self, id: i64) -> Result<bool> {
        Ok(self
            .conn()
            .execute("DELETE FROM setlists WHERE id = ?1", [id])?
            > 0)
    }

    // ---- Activity log.

    pub fn log(&self, level: Level, source: &str, message: &str) -> Result<()> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO logs (at, level, source, message) VALUES (?1, ?2, ?3, ?4)",
            params![now_ms(), level.as_str(), source, clip(message, 1000)],
        )?;
        conn.execute(
            "DELETE FROM logs WHERE id <= (SELECT MAX(id) FROM logs) - ?1",
            [LOG_LIMIT],
        )?;
        Ok(())
    }

    /// The newest entries first.
    pub fn logs(&self, limit: u32) -> Result<Vec<LogEntry>> {
        let conn = self.conn();
        let mut stmt = conn
            .prepare("SELECT id, at, level, source, message FROM logs ORDER BY id DESC LIMIT ?1")?;
        let rows = stmt
            .query_map([limit.min(LOG_LIMIT as u32)], |r| {
                Ok(LogEntry {
                    id: r.get(0)?,
                    at: r.get(1)?,
                    level: r.get(2)?,
                    source: r.get(3)?,
                    message: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    pub fn clear_logs(&self) -> Result<()> {
        self.conn().execute("DELETE FROM logs", [])?;
        Ok(())
    }
}

fn migrate(conn: &mut Connection) -> Result<()> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version.max(0) as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// Open the database in the app data folder and register it as state.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let db = Db::open(&dir.join(FILE))?;
    let legacy = std::fs::read_to_string(dir.join(LEGACY_SETTINGS)).ok();
    match db.import_legacy_settings(legacy.as_deref()) {
        Ok(n) if n > 0 => {
            let _ = db.log(
                Level::Info,
                "app",
                &format!("Imported {n} settings from settings.json"),
            );
        }
        Ok(_) => {}
        Err(e) => {
            let _ = db.log(
                Level::Warn,
                "app",
                &format!("Couldn't import old settings: {e}"),
            );
        }
    }
    app.manage(db);
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    fn as_str(self) -> &'static str {
        match self {
            Level::Info => "info",
            Level::Warn => "warn",
            Level::Error => "error",
        }
    }
}

/// Add a line to the activity log, if the database is open. Never fails:
/// the log must not get in the way of the app.
pub fn log<R: Runtime>(app: &AppHandle<R>, level: Level, source: &str, message: &str) {
    if let Some(db) = app.try_state::<Db>() {
        let _ = db.log(level, source, message);
    }
}

// ---- Types.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedSong {
    pub ccli_number: String,
    pub title: String,
    pub slug: String,
    pub authors: Vec<String>,
    pub default_key: String,
    pub fetched_at: i64,
}

impl CachedSong {
    fn from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        let authors: String = r.get(3)?;
        Ok(Self {
            ccli_number: r.get(0)?,
            title: r.get(1)?,
            slug: r.get(2)?,
            authors: serde_json::from_str(&authors).unwrap_or_default(),
            default_key: r.get(4)?,
            fetched_at: r.get(5)?,
        })
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SetlistSummary {
    pub id: i64,
    pub name: String,
    pub service_date: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// Song titles (or what was typed, if unmatched), in order.
    pub titles: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedItem {
    pub input: String,
    #[serde(default)]
    pub song_number: Option<String>,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub keys: Vec<String>,
    /// The row's own chart options; the UI checks them when loading.
    #[serde(default)]
    pub options: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetlistInput {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    pub service_date: String,
    pub items: Vec<SavedItem>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: i64,
    pub at: i64,
    pub level: String,
    pub source: String,
    pub message: String,
}

// ---- Commands that only touch the database.

#[tauri::command]
pub fn get_settings(db: State<'_, Db>) -> Result<serde_json::Map<String, serde_json::Value>> {
    db.settings()
}

#[tauri::command]
pub fn set_setting(db: State<'_, Db>, key: String, value: serde_json::Value) -> Result<()> {
    db.set_setting(&key, &value)
}

#[tauri::command]
pub fn list_setlists(db: State<'_, Db>) -> Result<Vec<SetlistSummary>> {
    db.list_setlists()
}

#[tauri::command]
pub fn delete_setlist(db: State<'_, Db>, id: i64) -> Result<()> {
    if db.delete_setlist(id)? {
        let _ = db.log(
            Level::Info,
            "setlists",
            &format!("Deleted saved set list #{id}"),
        );
    }
    Ok(())
}

#[tauri::command]
pub fn get_logs(db: State<'_, Db>, limit: Option<u32>) -> Result<Vec<LogEntry>> {
    db.logs(limit.unwrap_or(500))
}

#[tauri::command]
pub fn clear_logs(db: State<'_, Db>) -> Result<()> {
    db.clear_logs()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(n: &str, at: i64) -> CachedSong {
        CachedSong {
            ccli_number: n.into(),
            title: "No One".into(),
            slug: "no-one".into(),
            authors: vec!["A. Writer".into()],
            default_key: "D".into(),
            fetched_at: at,
        }
    }

    fn item(input: &str, number: Option<&str>) -> SavedItem {
        SavedItem {
            input: input.into(),
            song_number: number.map(Into::into),
            slug: number.map(|_| "no-one".into()),
            title: number.map(|_| "No One".into()),
            keys: vec!["D".into(), "Numbers".into()],
            options: Some(serde_json::json!({ "columns": 2, "fontSize": 20 })),
        }
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        migrate(&mut conn).unwrap();
        let v: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v as usize, MIGRATIONS.len());
    }

    #[test]
    fn caches_and_updates_song_facts() {
        let db = Db::in_memory();
        assert_eq!(db.cached_song("7188354").unwrap(), None);
        db.put_song(&song("7188354", 1)).unwrap();
        let mut newer = song("7188354", 2);
        newer.title = "No One (Live)".into();
        db.put_song(&newer).unwrap();
        assert_eq!(db.cached_song("7188354").unwrap(), Some(newer));
    }

    #[test]
    fn stores_only_known_settings() {
        let db = Db::in_memory();
        db.set_setting("theme", &serde_json::json!("dark")).unwrap();
        db.set_setting("theme", &serde_json::json!("light"))
            .unwrap();
        assert!(db.set_setting("cookie", &serde_json::json!("x")).is_err());
        let s = db.settings().unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s["theme"], "light");
    }

    #[test]
    fn imports_legacy_settings_once() {
        let db = Db::in_memory();
        let legacy = r#"{"outputFolder":"D:/Charts","includeCcliNumber":false,"junk":1}"#;
        assert_eq!(db.import_legacy_settings(Some(legacy)).unwrap(), 2);
        assert_eq!(db.settings().unwrap()["outputFolder"], "D:/Charts");
        db.set_setting("outputFolder", &serde_json::json!("E:/New"))
            .unwrap();
        assert_eq!(db.import_legacy_settings(Some(legacy)).unwrap(), 0);
        assert_eq!(db.settings().unwrap()["outputFolder"], "E:/New");
    }

    #[test]
    fn imports_nothing_without_a_legacy_file() {
        let db = Db::in_memory();
        assert_eq!(db.import_legacy_settings(None).unwrap(), 0);
        assert_eq!(db.import_legacy_settings(Some("{}")).unwrap(), 0);
    }

    #[test]
    fn saves_loads_updates_and_deletes_setlists() {
        let db = Db::in_memory();
        let mut input = SetlistInput {
            id: None,
            name: "  Morning  ".into(),
            service_date: "2026-12-13".into(),
            items: vec![item("7188354", Some("7188354")), item("holy forever", None)],
        };
        let id = db.save_setlist(&input).unwrap();
        let (summary, items) = db.load_setlist(id).unwrap().unwrap();
        assert_eq!(summary.name, "Morning");
        assert_eq!(summary.titles, ["No One", "holy forever"]);
        assert_eq!(items, input.items);

        input.id = Some(id);
        input.items.truncate(1);
        assert_eq!(db.save_setlist(&input).unwrap(), id);
        assert_eq!(db.load_setlist(id).unwrap().unwrap().1.len(), 1);
        assert_eq!(db.list_setlists().unwrap().len(), 1);

        assert!(db.delete_setlist(id).unwrap());
        assert!(db.load_setlist(id).unwrap().is_none());
        let orphans: i64 = db
            .conn()
            .query_row("SELECT COUNT(*) FROM setlist_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(orphans, 0);
    }

    #[test]
    fn saving_a_missing_id_creates_a_new_list() {
        let db = Db::in_memory();
        let input = SetlistInput {
            id: Some(99),
            name: String::new(),
            service_date: "2026-12-13".into(),
            items: vec![],
        };
        let id = db.save_setlist(&input).unwrap();
        assert_ne!(id, 99);
        assert!(db.load_setlist(id).unwrap().is_some());
    }

    #[test]
    fn lists_newest_service_first() {
        let db = Db::in_memory();
        for date in ["2026-12-06", "2026-12-20", "2026-12-13"] {
            db.save_setlist(&SetlistInput {
                id: None,
                name: date.into(),
                service_date: date.into(),
                items: vec![],
            })
            .unwrap();
        }
        let dates: Vec<_> = db
            .list_setlists()
            .unwrap()
            .into_iter()
            .map(|l| l.service_date)
            .collect();
        assert_eq!(dates, ["2026-12-20", "2026-12-13", "2026-12-06"]);
    }

    #[test]
    fn keeps_the_log_short_and_newest_first() {
        let db = Db::in_memory();
        for i in 0..(LOG_LIMIT + 5) {
            db.log(Level::Info, "test", &format!("line {i}")).unwrap();
        }
        let logs = db.logs(10_000).unwrap();
        assert_eq!(logs.len() as i64, LOG_LIMIT);
        assert_eq!(logs[0].message, format!("line {}", LOG_LIMIT + 4));
        db.clear_logs().unwrap();
        assert!(db.logs(10).unwrap().is_empty());
    }

    #[test]
    fn clips_long_text_on_char_boundaries() {
        assert_eq!(clip("  ééé  ", 2), "éé");
        assert_eq!(clip("ab", 5), "ab");
    }
}
