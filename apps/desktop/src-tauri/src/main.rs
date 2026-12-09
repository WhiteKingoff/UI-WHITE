// No console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use nx_project::{NewProject, ProjectManifest, RecentEntry};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            default_projects_dir,
            create_project,
            open_project,
            list_recent,
            remove_recent,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start UI White");
}
