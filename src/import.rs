//! Brings bookmarks over from other browsers. It reads only each profile's Bookmarks
//! file, and only when you ask. No passwords, cookies or history.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::store::{Bookmark, MAX_BOOKMARKS, bookmark};

/// (id, name, folder inside %LOCALAPPDATA%)
const BROWSERS: &[(&str, &str, &str)] = &[
    ("chrome", "Google Chrome", "Google/Chrome/User Data"),
    ("edge", "Microsoft Edge", "Microsoft/Edge/User Data"),
    ("brave", "Brave", "BraveSoftware/Brave-Browser/User Data"),
    ("vivaldi", "Vivaldi", "Vivaldi/User Data"),
    ("chromium", "Chromium", "Chromium/User Data"),
];

pub struct Profile {
    /// What the toolbar sends back. It never sends a file path.
    pub id: String,
    pub name: String,
    file: PathBuf,
}

pub fn profiles(local_app_data: &Path) -> Vec<Profile> {
    let mut found = Vec::new();
    for (id, name, folder) in BROWSERS {
        let base = local_app_data.join(folder);
        let Ok(entries) = std::fs::read_dir(&base) else { continue };
        let mut names: Vec<String> = entries
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n == "Default" || n.strip_prefix("Profile ").is_some_and(|r| r.parse::<u32>().is_ok()))
            .collect();
        names.sort();
        for profile in names {
            let file = base.join(&profile).join("Bookmarks");
            if file.is_file() {
                found.push(Profile { id: format!("{id}:{profile}"), name: format!("{name} ({profile})"), file });
            }
        }
    }
    found
}

pub fn parse(data: &Value) -> Vec<Bookmark> {
    fn walk(node: &Value, depth: u32, out: &mut Vec<Bookmark>) {
        if depth > 30 || out.len() >= MAX_BOOKMARKS {
            return;
        }
        if node["type"] == "url" {
            out.extend(bookmark(node["name"].as_str().unwrap_or(""), node["url"].as_str().unwrap_or("")));
        } else if let Some(children) = node["children"].as_array() {
            for child in children {
                walk(child, depth + 1, out);
            }
        }
    }
    let mut out = Vec::new();
    if let Some(roots) = data["roots"].as_object() {
        for root in roots.values() {
            walk(root, 0, &mut out);
        }
    }
    out
}

pub fn read(profile: &Profile) -> Option<Vec<Bookmark>> {
    if std::fs::metadata(&profile.file).ok()?.len() > 20_000_000 {
        return None;
    }
    serde_json::from_str(&std::fs::read_to_string(&profile.file).ok()?).ok().map(|v| parse(&v))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_web_bookmarks_are_imported_from_found_profiles() {
        let data = json!({ "roots": { "bar": { "type": "folder", "children": [
            { "type": "url", "name": "A", "url": "https://a.example/" },
            { "type": "url", "name": "Script", "url": "javascript:alert(1)" },
            { "type": "folder", "children": [{ "type": "url", "name": "", "url": "http://b.example/" }] }
        ] } } });
        let found = parse(&data);
        assert_eq!(found.len(), 2);
        assert_eq!(found[1].title, "http://b.example/");

        let root = std::env::temp_dir().join(format!("karrot-test-import-{}", std::process::id()));
        let folder = root.join("Google/Chrome/User Data/Default");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("Bookmarks"), data.to_string()).unwrap();
        let list = profiles(&root);
        assert_eq!(list.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), vec!["chrome:Default"]);
        assert_eq!(read(&list[0]).unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(root);
    }
}
