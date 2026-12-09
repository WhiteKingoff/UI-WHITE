// No console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use nx_project::{FileEntry, NewProject, ProjectManifest, RecentEntry};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectInfo {
    path: String,
    manifest: ProjectManifest,
}

/// Commands return plain strings as errors: the UI shows them in a toast as-is.
type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn recent_file(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_config_dir().map_err(err)?.join("recent.json"))
}

fn remember(app: &AppHandle, dir: &Path, manifest: &ProjectManifest) {
    // Failing to update the recent list must never fail opening a project.
    if let Ok(file) = recent_file(app) {
        let _ = nx_project::touch_recent(
            &file,
            RecentEntry {
                path: dir.to_string_lossy().into_owned(),
                name: manifest.name.clone(),
                mc_version: manifest.mc_version.clone(),
                opened_at: nx_project::now_secs(),
            },
        );
    }
}

/// Where the asset library keeps its packs; addressed like a project folder.
#[tauri::command]
fn library_dir(app: AppHandle) -> CmdResult<String> {
    Ok(app.path().app_data_dir().map_err(err)?.join("library").to_string_lossy().into_owned())
}

#[tauri::command]
fn default_projects_dir(app: AppHandle) -> CmdResult<String> {
    let dir = app
        .path()
        .document_dir()
        .map_err(err)?
        .join("UI White Projects");
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn create_project(app: AppHandle, parent_dir: String, project: NewProject) -> CmdResult<ProjectInfo> {
    let (dir, manifest) =
        nx_project::create_project(Path::new(&parent_dir), project).map_err(err)?;
    remember(&app, &dir, &manifest);
    Ok(ProjectInfo {
        path: dir.to_string_lossy().into_owned(),
        manifest,
    })
}

#[tauri::command]
fn open_project(app: AppHandle, path: String) -> CmdResult<ProjectInfo> {
    let dir = PathBuf::from(&path);
    let manifest = nx_project::open_project(&dir).map_err(err)?;
    remember(&app, &dir, &manifest);
    Ok(ProjectInfo { path, manifest })
}

#[tauri::command]
fn list_recent(app: AppHandle) -> CmdResult<Vec<RecentEntry>> {
    Ok(nx_project::load_recent(&recent_file(&app)?))
}

#[tauri::command]
fn remove_recent(app: AppHandle, path: String) -> CmdResult<Vec<RecentEntry>> {
    nx_project::remove_recent(&recent_file(&app)?, &path).map_err(err)
}

// ---- project files ---------------------------------------------------------
// Paths are relative to the project folder and validated by nx_project::resolve.

#[tauri::command]
fn list_files(project: String, dir: String) -> CmdResult<Vec<FileEntry>> {
    nx_project::list_files(Path::new(&project), &dir).map_err(err)
}

#[tauri::command]
fn read_file(project: String, path: String) -> CmdResult<Vec<u8>> {
    nx_project::read_file(Path::new(&project), &path).map_err(err)
}

#[tauri::command]
fn write_file(project: String, path: String, bytes: Vec<u8>) -> CmdResult<()> {
    nx_project::write_file(Path::new(&project), &path, &bytes).map_err(err)
}

#[tauri::command]
fn delete_file(project: String, path: String) -> CmdResult<()> {
    nx_project::delete_file(Path::new(&project), &path).map_err(err)
}

/// "Save as" for exports. The destination is chosen in a native dialog on this
/// side, so the UI can never write to a path the user did not pick.
/// Returns the saved path, or None when the dialog was cancelled.
#[tauri::command]
async fn export_file(app: AppHandle, suggested_name: String, bytes: Vec<u8>) -> CmdResult<Option<String>> {
    let mut dialog = app.dialog().file().set_file_name(&suggested_name);
    if let Some(ext) = Path::new(&suggested_name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    std::fs::write(&path, bytes).map_err(err)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            default_projects_dir,
            library_dir,
            create_project,
            open_project,
            list_recent,
            remove_recent,
            list_files,
            read_file,
            write_file,
            delete_file,
            export_file,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start UI White");
}
