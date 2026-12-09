//! Recently opened projects, stored as one small JSON file in the app config dir.

use crate::write_atomic;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

pub const RECENT_LIMIT: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: String,
    pub name: String,
    pub mc_version: String,
    /// Unix seconds.
    pub opened_at: u64,
}

/// A missing or damaged file is just an empty list: recents are a convenience, never an error.
pub fn load_recent(file: &Path) -> Vec<RecentEntry> {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Moves `entry` to the front (deduplicated by path) and saves.
pub fn touch_recent(file: &Path, entry: RecentEntry) -> std::io::Result<Vec<RecentEntry>> {
    let mut list = load_recent(file);
    list.retain(|e| !same_path(&e.path, &entry.path));
    list.insert(0, entry);
    list.truncate(RECENT_LIMIT);
    save(file, &list)?;
    Ok(list)
}

pub fn remove_recent(file: &Path, path: &str) -> std::io::Result<Vec<RecentEntry>> {
    let mut list = load_recent(file);
    list.retain(|e| !same_path(&e.path, path));
    save(file, &list)?;
    Ok(list)
}

fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

fn save(file: &Path, list: &[RecentEntry]) -> std::io::Result<()> {
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_vec_pretty(list).map_err(std::io::Error::other)?;
    write_atomic(file, &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(path: &str, at: u64) -> RecentEntry {
        RecentEntry {
            path: path.into(),
            name: path.into(),
            mc_version: "1.21.4".into(),
            opened_at: at,
        }
    }

    #[test]
    fn touch_dedupes_orders_and_caps() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("cfg").join("recent.json");
        assert!(load_recent(&file).is_empty());

        touch_recent(&file, entry("a", 1)).unwrap();
        touch_recent(&file, entry("b", 2)).unwrap();
        let list = touch_recent(&file, entry("a", 3)).unwrap();
        assert_eq!(
            list.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
        assert_eq!(list[0].opened_at, 3);

        for i in 0..30 {
            touch_recent(&file, entry(&format!("p{i}"), i)).unwrap();
        }
        assert_eq!(load_recent(&file).len(), RECENT_LIMIT);

        let list = remove_recent(&file, "p29").unwrap();
        assert!(list.iter().all(|e| e.path != "p29"));
    }

    #[test]
    fn damaged_file_is_empty_list() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("recent.json");
        fs::write(&file, b"{not json").unwrap();
        assert!(load_recent(&file).is_empty());
    }
}
