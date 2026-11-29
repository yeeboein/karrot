//! Settings, bookmarks and saved tabs, kept as small files in Karrot's data folder.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::address;

pub const MAX_BOOKMARKS: usize = 5000;
const MAX_SAVED_TABS: usize = 40;

/// Name, address of the results page, and the name of its search word.
pub const ENGINES: &[(&str, &str, &str)] = &[
    ("DuckDuckGo", "https://duckduckgo.com/", "q"),
    ("Brave Search", "https://search.brave.com/search", "q"),
    ("Startpage", "https://www.startpage.com/do/search", "query"),
    ("Mojeek", "https://www.mojeek.com/search", "q"),
    ("Ecosia", "https://www.ecosia.org/search", "q"),
    ("Bing", "https://www.bing.com/search", "q"),
    ("Google", "https://www.google.com/search", "q"),
];

pub fn engine(name: &str) -> (&'static str, &'static str, &'static str) {
    ENGINES.iter().copied().find(|e| e.0 == name).unwrap_or(ENGINES[0])
}

#[derive(Clone, PartialEq, Debug)]
pub struct Settings {
    pub engine: String,
    /// Open last time's tabs. Off unless chosen, because it writes addresses to disk.
    pub restore_tabs: bool,
    pub shields: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { engine: ENGINES[0].0.into(), restore_tabs: false, shields: true }
    }
}

#[derive(Clone, PartialEq, Debug)]
pub struct Bookmark {
    pub title: String,
    pub url: String,
}

pub fn bookmark(title: &str, url: &str) -> Option<Bookmark> {
    if url.len() > 4000 || !address::is_allowed(url) {
        return None;
    }
    let title: String = title.trim().chars().take(300).collect();
    Some(Bookmark { title: if title.is_empty() { url.chars().take(300).collect() } else { title }, url: url.into() })
}

/// Adds only addresses not already there, and says how many were added.
pub fn merge(existing: &mut Vec<Bookmark>, incoming: Vec<Bookmark>) -> usize {
    let before = existing.len();
    let mut seen: std::collections::HashSet<String> = existing.iter().map(|b| b.url.clone()).collect();
    for item in incoming {
        if existing.len() < MAX_BOOKMARKS && seen.insert(item.url.clone()) {
            existing.push(item);
        }
    }
    existing.len() - before
}

pub struct Store {
    folder: PathBuf,
    pub settings: Settings,
    pub bookmarks: Vec<Bookmark>,
}

fn read(path: &Path) -> Value {
    match std::fs::metadata(path) {
        Ok(m) if m.len() <= 20_000_000 => std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null),
        _ => Value::Null,
    }
}

/// Written to a second file first, so that a crash cannot leave half a file.
fn write(path: &Path, value: &Value) -> std::io::Result<()> {
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, value.to_string())?;
    std::fs::rename(temporary, path)
}

impl Store {
    pub fn load(folder: PathBuf) -> Store {
        let _ = std::fs::create_dir_all(&folder);
        let saved = read(&folder.join("settings.json"));
        let mut settings = Settings::default();
        if let Some(name) = saved["engine"].as_str() {
            settings.engine = engine(name).0.into();
        }
        settings.restore_tabs = saved["restoreTabs"].as_bool().unwrap_or(settings.restore_tabs);
        settings.shields = saved["shields"].as_bool().unwrap_or(settings.shields);
        let bookmarks = read(&folder.join("bookmarks.json"))
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|b| bookmark(b["title"].as_str().unwrap_or(""), b["url"].as_str().unwrap_or("")))
                    .take(MAX_BOOKMARKS)
                    .collect()
            })
            .unwrap_or_default();
        Store { folder, settings, bookmarks }
    }

    pub fn save_settings(&self) -> std::io::Result<()> {
        let s = &self.settings;
        write(&self.folder.join("settings.json"), &json!({ "engine": s.engine, "restoreTabs": s.restore_tabs, "shields": s.shields }))?;
        if !s.restore_tabs {
            // Turning the option off also forgets what was saved.
            let _ = std::fs::remove_file(self.folder.join("tabs.json"));
        }
        Ok(())
    }

    pub fn save_bookmarks(&self) -> std::io::Result<()> {
        let list: Vec<Value> = self.bookmarks.iter().map(|b| json!({ "title": b.title, "url": b.url })).collect();
        write(&self.folder.join("bookmarks.json"), &Value::from(list))
    }

    /// Adds the page, or removes it if it is already bookmarked. True if it was added.
    pub fn toggle_bookmark(&mut self, title: &str, url: &str) -> Option<bool> {
        let item = bookmark(title, url)?;
        if let Some(index) = self.bookmarks.iter().position(|b| b.url == item.url) {
            self.bookmarks.remove(index);
            return Some(false);
        }
        (self.bookmarks.len() < MAX_BOOKMARKS).then(|| {
            self.bookmarks.push(item);
            true
        })
    }

    /// Remembers the open tabs, if you asked for that. Never given incognito tabs.
    pub fn save_tabs(&self, addresses: &[String]) -> std::io::Result<()> {
        if !self.settings.restore_tabs {
            return Ok(());
        }
        let list: Vec<&String> = addresses.iter().filter(|a| address::is_allowed(a)).take(MAX_SAVED_TABS).collect();
        write(&self.folder.join("tabs.json"), &json!(list))
    }

    pub fn saved_tabs(&self) -> Vec<String> {
        if !self.settings.restore_tabs {
            return Vec::new();
        }
        read(&self.folder.join("tabs.json"))
            .as_array()
            .map(|list| list.iter().filter_map(Value::as_str).filter(|a| address::is_allowed(a)).take(MAX_SAVED_TABS).map(String::from).collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let f = std::env::temp_dir().join(format!("karrot-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&f);
        f
    }

    #[test]
    fn settings_and_bookmarks_survive_and_bad_values_are_dropped() {
        let dir = folder("store");
        let mut store = Store::load(dir.clone());
        assert_eq!(store.settings, Settings::default());
        store.settings.engine = "Brave Search".into();
        store.settings.shields = false;
        store.save_settings().unwrap();
        assert_eq!(store.toggle_bookmark("A", "https://a.example/"), Some(true));
        assert_eq!(store.toggle_bookmark("Bad", "javascript:alert(1)"), None);
        store.save_bookmarks().unwrap();
        let mut again = Store::load(dir.clone());
        assert_eq!(again.settings.engine, "Brave Search");
        assert!(!again.settings.shields);
        assert_eq!(again.bookmarks.len(), 1);
        assert_eq!(again.toggle_bookmark("A", "https://a.example/"), Some(false));
        std::fs::write(dir.join("settings.json"), r#"{"engine":"Evil","shields":"yes"}"#).unwrap();
        assert_eq!(Store::load(dir.clone()).settings, Settings::default());
        std::fs::write(dir.join("bookmarks.json"), "not json").unwrap();
        assert!(Store::load(dir.clone()).bookmarks.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn tabs_are_saved_only_when_asked_and_forgotten_when_turned_off() {
        let dir = folder("tabs");
        let mut store = Store::load(dir.clone());
        let open = vec!["https://a.example/".to_string(), "file:///c:/x".to_string(), String::new()];
        store.save_tabs(&open).unwrap();
        assert!(!dir.join("tabs.json").exists());
        store.settings.restore_tabs = true;
        store.save_tabs(&open).unwrap();
        assert_eq!(store.saved_tabs(), vec!["https://a.example/".to_string()]);
        store.settings.restore_tabs = false;
        store.save_settings().unwrap();
        assert!(!dir.join("tabs.json").exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
