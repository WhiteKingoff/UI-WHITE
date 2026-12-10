//! Project format for UI White.
//!
//! A project is a plain folder (git- and backup-friendly):
//!
//! ```text
//! my_server_ui/
//!   project.nx.json   manifest (this module)
//!   menus/ sprites/ huds/ palettes/ assets/ export/
//! ```

mod files;
mod recent;

pub use files::{delete_file, list_files, list_tree, read_file, resolve, write_file, FileEntry, TREE_LIMIT};
pub use recent::{load_recent, remove_recent, touch_recent, RecentEntry, RECENT_LIMIT};

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Bump when the manifest shape changes; add a step to [`migrate`].
pub const SCHEMA_VERSION: u32 = 1;
pub const MANIFEST_FILE: &str = "project.nx.json";
pub const SUBDIRS: [&str; 6] = ["menus", "sprites", "huds", "palettes", "assets", "export"];

/// Start of the Unicode Private Use Area: the lowest first codepoint a project may have.
pub const DEFAULT_CODEPOINT_START: u32 = 0xE000;
/// First codepoint of a new project. CraftEngine, ItemsAdder and Oraxen hand out
/// characters from U+E000 up, so a pack of ours next to theirs would fight over
/// the same characters there.
pub const NEW_PROJECT_CODEPOINT_START: u32 = 0xE900;
const PUA_END: u32 = 0xF8FF;

#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    #[error("project name is empty")]
    EmptyName,
    #[error("invalid namespace `{0}`: use lowercase latin letters, digits, `_`, `-`, `.`")]
    InvalidNamespace(String),
    #[error("codepoint U+{0:04X} is outside the Private Use Area (U+E000..U+F8FF)")]
    InvalidCodepoint(u32),
    #[error("folder already exists and is not empty: {0}")]
    FolderNotEmpty(PathBuf),
    #[error("invalid file path `{0}`")]
    BadPath(String),
    #[error("no project found in {0}")]
    NotAProject(PathBuf),
    #[error("project was saved by a newer version of the app (schema {found}, supported {supported})")]
    TooNew { found: u32, supported: u32 },
    #[error("manifest is damaged: {0}")]
    BadManifest(#[from] serde_json::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    pub schema_version: u32,
    pub name: String,
    /// Resource pack namespace: `assets/<namespace>/...`.
    pub namespace: String,
    /// Minecraft Java version the project targets, e.g. `1.21.4`.
    pub mc_version: String,
    /// Exporter ids, e.g. `deluxemenus`, `itemsadder`.
    pub targets: Vec<String>,
    /// First codepoint used for generated glyphs.
    pub codepoint_start: u32,
    /// Unix seconds.
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProject {
    pub name: String,
    pub namespace: String,
    pub mc_version: String,
    #[serde(default)]
    pub targets: Vec<String>,
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Minecraft resource-location namespace rules.
pub fn is_valid_namespace(ns: &str) -> bool {
    !ns.is_empty()
        && ns.len() <= 64
        && ns
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-' | b'.'))
}

/// Turns a display name into a safe folder name / namespace candidate.
/// Non-latin names (e.g. Cyrillic) collapse to `fallback`.
pub fn slugify(name: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut pending_sep = false;
    for ch in name.trim().chars() {
        let c = ch.to_ascii_lowercase();
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if pending_sep && !out.is_empty() {
                out.push('_');
            }
            pending_sep = false;
            out.push(c);
        } else {
            pending_sep = true;
        }
    }
    if out.is_empty() {
        fallback.to_string()
    } else {
        out
    }
}

/// Folder name for a project: keeps unicode letters, strips characters Windows forbids.
pub fn folder_name(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() {
        "project".into()
    } else {
        cleaned
    }
}

impl ProjectManifest {
    pub fn validate(&self) -> Result<(), ProjectError> {
        if self.name.trim().is_empty() {
            return Err(ProjectError::EmptyName);
        }
        if !is_valid_namespace(&self.namespace) {
            return Err(ProjectError::InvalidNamespace(self.namespace.clone()));
        }
        if !(DEFAULT_CODEPOINT_START..=PUA_END).contains(&self.codepoint_start) {
            return Err(ProjectError::InvalidCodepoint(self.codepoint_start));
        }
        Ok(())
    }
}

/// Creates `<parent>/<folder_name(name)>` with the standard layout and manifest.
pub fn create_project(
    parent: &Path,
    new: NewProject,
) -> Result<(PathBuf, ProjectManifest), ProjectError> {
    let now = now_secs();
    let manifest = ProjectManifest {
        schema_version: SCHEMA_VERSION,
        name: new.name.trim().to_string(),
        namespace: new.namespace,
        mc_version: new.mc_version,
        targets: new.targets,
        codepoint_start: NEW_PROJECT_CODEPOINT_START,
        created_at: now,
        updated_at: now,
    };
    manifest.validate()?;

    let dir = parent.join(folder_name(&manifest.name));
    if dir.exists() && fs::read_dir(&dir)?.next().is_some() {
        return Err(ProjectError::FolderNotEmpty(dir));
    }
    fs::create_dir_all(&dir)?;
    for sub in SUBDIRS {
        fs::create_dir_all(dir.join(sub))?;
    }
    write_manifest(&dir, &manifest)?;
    Ok((dir, manifest))
}

pub fn open_project(dir: &Path) -> Result<ProjectManifest, ProjectError> {
    let file = dir.join(MANIFEST_FILE);
    if !file.is_file() {
        return Err(ProjectError::NotAProject(dir.to_path_buf()));
    }
    let raw: serde_json::Value = serde_json::from_slice(&fs::read(&file)?)?;
    let manifest: ProjectManifest = serde_json::from_value(migrate(raw)?)?;
    manifest.validate()?;
    // Folders may have been removed by hand; restore them so later saves cannot fail.
    for sub in SUBDIRS {
        fs::create_dir_all(dir.join(sub))?;
    }
    Ok(manifest)
}

/// Saves the manifest, stamping `updated_at`.
pub fn save_manifest(dir: &Path, manifest: &mut ProjectManifest) -> Result<(), ProjectError> {
    manifest.validate()?;
    manifest.updated_at = now_secs();
    write_manifest(dir, manifest)
}

/// Upgrades an on-disk manifest to [`SCHEMA_VERSION`].
fn migrate(raw: serde_json::Value) -> Result<serde_json::Value, ProjectError> {
    let found = raw
        .get("schemaVersion")
        .and_then(|v| v.as_u64())
        .unwrap_or(1) as u32;
    if found > SCHEMA_VERSION {
        return Err(ProjectError::TooNew {
            found,
            supported: SCHEMA_VERSION,
        });
    }
    // Future: `if found < 2 { ... }` steps go here, oldest first.
    Ok(raw)
}

fn write_manifest(dir: &Path, manifest: &ProjectManifest) -> Result<(), ProjectError> {
    let mut json = serde_json::to_vec_pretty(manifest)?;
    json.push(b'\n');
    write_atomic(&dir.join(MANIFEST_FILE), &json)?;
    Ok(())
}

/// Write-then-rename so a crash mid-save never leaves a truncated file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new(name: &str, ns: &str) -> NewProject {
        NewProject {
            name: name.into(),
            namespace: ns.into(),
            mc_version: "1.21.4".into(),
            targets: vec!["deluxemenus".into()],
        }
    }

    #[test]
    fn create_then_open_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let (dir, created) = create_project(tmp.path(), new("Daily Gifts", "daily_gifts")).unwrap();
        assert!(dir.ends_with("Daily Gifts"));
        for sub in SUBDIRS {
            assert!(dir.join(sub).is_dir());
        }
        let opened = open_project(&dir).unwrap();
        assert_eq!(created, opened);
        assert_eq!(opened.codepoint_start, 0xE900);
    }

    #[test]
    fn rejects_bad_input() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(matches!(
            create_project(tmp.path(), new("  ", "ns")),
            Err(ProjectError::EmptyName)
        ));
        assert!(matches!(
            create_project(tmp.path(), new("A", "Bad NS")),
            Err(ProjectError::InvalidNamespace(_))
        ));
    }

    #[test]
    fn refuses_non_empty_folder() {
        let tmp = tempfile::tempdir().unwrap();
        create_project(tmp.path(), new("Shop", "shop")).unwrap();
        assert!(matches!(
            create_project(tmp.path(), new("Shop", "shop")),
            Err(ProjectError::FolderNotEmpty(_))
        ));
    }

    #[test]
    fn open_errors() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(matches!(
            open_project(tmp.path()),
            Err(ProjectError::NotAProject(_))
        ));

        let (dir, _) = create_project(tmp.path(), new("Future", "future")).unwrap();
        let file = dir.join(MANIFEST_FILE);
        let text = fs::read_to_string(&file)
            .unwrap()
            .replace("\"schemaVersion\": 1", "\"schemaVersion\": 99");
        fs::write(&file, text).unwrap();
        assert!(matches!(
            open_project(&dir),
            Err(ProjectError::TooNew { found: 99, .. })
        ));
    }

    #[test]
    fn save_updates_manifest_and_restores_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let (dir, mut m) = create_project(tmp.path(), new("Hud", "hud")).unwrap();
        m.targets.push("nexo".into());
        save_manifest(&dir, &mut m).unwrap();
        fs::remove_dir(dir.join("huds")).unwrap();
        let opened = open_project(&dir).unwrap();
        assert_eq!(opened.targets, vec!["deluxemenus", "nexo"]);
        assert!(dir.join("huds").is_dir());
        assert!(!dir.join("project.nx.json.tmp").exists());
    }

    #[test]
    fn slug_and_folder_names() {
        assert_eq!(slugify("Daily Gifts!", "project"), "daily_gifts");
        assert_eq!(slugify("  My--Server 2 ", "project"), "my_server_2");
        assert_eq!(slugify("Магазин", "project"), "project");
        assert_eq!(folder_name("Магазин: донат?"), "Магазин_ донат_");
        assert_eq!(folder_name("..."), "project");
        assert!(is_valid_namespace("my.pack-1_a"));
        assert!(!is_valid_namespace("My"));
        assert!(!is_valid_namespace(""));
    }
}
