//! File access confined to a project folder.
//!
//! The UI addresses files by a `/`-separated path relative to the project root.
//! Every path goes through [`resolve`], so nothing the UI sends can read or write
//! outside the project.

use crate::{write_atomic, ProjectError};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub size: u64,
    /// Unix seconds.
    pub modified_at: u64,
}

/// Maps a relative path to a location inside `project`, rejecting anything that
/// could escape it (absolute paths, `..`, drive letters, Windows-reserved characters).
pub fn resolve(project: &Path, rel: &str) -> Result<PathBuf, ProjectError> {
    let bad = || ProjectError::BadPath(rel.to_string());
    if rel.is_empty() || rel.len() > 400 {
        return Err(bad());
    }
    let mut out = project.to_path_buf();
    for part in rel.split('/') {
        let ok = !part.is_empty()
            && part != "."
            && part != ".."
            && !part.ends_with(['.', ' '])
            && !part.starts_with(' ')
            && !part.chars().any(|c| c.is_control() || r#"<>:"\|?*"#.contains(c));
        if !ok {
            return Err(bad());
        }
        out.push(part);
    }
    Ok(out)
}

/// Files (not folders) directly inside `rel_dir`, newest first. A missing folder is empty.
pub fn list_files(project: &Path, rel_dir: &str) -> Result<Vec<FileEntry>, ProjectError> {
    let dir = resolve(project, rel_dir)?;
    let read = match fs::read_dir(&dir) {
        Ok(read) => read,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut out = Vec::new();
    for entry in read {
        let entry = entry?;
        let meta = entry.metadata()?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !meta.is_file() || name.ends_with(".tmp") {
            continue;
        }
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(FileEntry { name, size: meta.len(), modified_at });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

/// Most files [`list_tree`] returns; a project folder is never meant to be this big.
pub const TREE_LIMIT: usize = 20_000;

/// Every file under `rel_dir`, at any depth, named by its `/`-separated path
/// relative to `rel_dir`, sorted by path. A missing folder is empty. Stops at
/// [`TREE_LIMIT`] files and eight levels; skips half-written `.tmp` files.
pub fn list_tree(project: &Path, rel_dir: &str) -> Result<Vec<FileEntry>, ProjectError> {
    fn walk(dir: &Path, prefix: &str, depth: u32, out: &mut Vec<FileEntry>) -> Result<(), ProjectError> {
        let read = match fs::read_dir(dir) {
            Ok(read) => read,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.into()),
        };
        for entry in read {
            if out.len() >= TREE_LIMIT {
                return Ok(());
            }
            let entry = entry?;
            let meta = entry.metadata()?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            if meta.is_dir() {
                if depth < 8 {
                    walk(&entry.path(), &path, depth + 1, out)?;
                }
            } else if meta.is_file() && !name.ends_with(".tmp") {
                let modified_at = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push(FileEntry { name: path, size: meta.len(), modified_at });
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(&resolve(project, rel_dir)?, "", 0, &mut out)?;
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub fn read_file(project: &Path, rel: &str) -> Result<Vec<u8>, ProjectError> {
    Ok(fs::read(resolve(project, rel)?)?)
}

/// Atomic write; creates parent folders.
pub fn write_file(project: &Path, rel: &str, bytes: &[u8]) -> Result<(), ProjectError> {
    let path = resolve(project, rel)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    Ok(write_atomic(&path, bytes)?)
}

/// Deleting a file that is already gone is not an error.
pub fn delete_file(project: &Path, rel: &str) -> Result<(), ProjectError> {
    match fs::remove_file(resolve(project, rel)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_keeps_paths_inside_project() {
        let root = Path::new("root");
        assert_eq!(resolve(root, "sprites/icons/a.nxs").unwrap(), root.join("sprites").join("icons").join("a.nxs"));
        assert_eq!(resolve(root, "Иконка 1.nxs").unwrap(), root.join("Иконка 1.nxs"));
        for bad in [
            "", "/etc/passwd", "../x", "a/../../x", "a//b", "./a", "C:/x", "a\\b", "a/b.", "a/ b", "con:1", "a/b?", "a\0b",
        ] {
            assert!(matches!(resolve(root, bad), Err(ProjectError::BadPath(_))), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn write_list_read_delete() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path();
        assert!(list_files(p, "sprites/icons").unwrap().is_empty(), "missing folder is empty");

        write_file(p, "sprites/icons/a.nxs", b"one").unwrap();
        write_file(p, "sprites/icons/b.nxs", b"three").unwrap();
        write_file(p, "sprites/icons/a.nxs", b"two!").unwrap();
        fs::create_dir(p.join("sprites/icons/folder")).unwrap();

        let mut names: Vec<_> = list_files(p, "sprites/icons").unwrap().into_iter().map(|f| (f.name, f.size)).collect();
        names.sort();
        assert_eq!(names, [("a.nxs".to_string(), 4), ("b.nxs".to_string(), 5)]);
        assert_eq!(read_file(p, "sprites/icons/a.nxs").unwrap(), b"two!");

        delete_file(p, "sprites/icons/a.nxs").unwrap();
        delete_file(p, "sprites/icons/a.nxs").unwrap();
        assert!(read_file(p, "sprites/icons/a.nxs").is_err());
        assert!(write_file(p, "../escape.txt", b"x").is_err());
    }

    #[test]
    fn tree_lists_nested_files() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path();
        assert!(list_tree(p, "server").unwrap().is_empty(), "missing folder is empty");
        write_file(p, "server/plugins.json", b"[]").unwrap();
        write_file(p, "server/plugins/TAB/config.yml", b"a: 1").unwrap();
        write_file(p, "server/plugins/TAB/x.tmp", b"half").unwrap();
        let names: Vec<_> = list_tree(p, "server").unwrap().into_iter().map(|f| (f.name, f.size)).collect();
        assert_eq!(names, [("plugins.json".to_string(), 2), ("plugins/TAB/config.yml".to_string(), 4)]);
    }
}
