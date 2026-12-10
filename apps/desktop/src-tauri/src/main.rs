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

/// Every file under a folder, at any depth; names are paths relative to it.
#[tauri::command]
async fn list_tree(project: String, dir: String) -> CmdResult<Vec<FileEntry>> {
    tauri::async_runtime::spawn_blocking(move || nx_project::list_tree(Path::new(&project), &dir).map_err(err))
        .await
        .map_err(err)?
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
async fn export_file(app: AppHandle, suggested_name: String, bytes: Vec<u8>, companions: Option<Vec<(String, Vec<u8>)>>) -> CmdResult<Option<String>> {
    let mut dialog = app.dialog().file().set_file_name(&suggested_name);
    if let Some(ext) = Path::new(&suggested_name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    std::fs::write(&path, bytes).map_err(err)?;
    // Companions go beside the chosen file, named after it (`logo.png` → `logo.png.mcmeta`).
    for (suffix, data) in companions.unwrap_or_default() {
        if suffix.contains(['/', '\\']) {
            continue;
        }
        let mut name = path.clone().into_os_string();
        name.push(&suffix);
        std::fs::write(PathBuf::from(name), data).map_err(err)?;
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

// ---- deploying to a server ---------------------------------------------------
// Saved servers live in the app's config folder; their API keys and RCON
// passwords in the system credential store. Network and disk work runs off the
// UI thread. Errors are `{code, detail}` for the UI to translate.

type DeployResult<T> = Result<T, nx_deploy::Error>;

fn servers_file(app: &AppHandle) -> DeployResult<PathBuf> {
    Ok(app.path().app_config_dir().map_err(|e| nx_deploy::Error::Io(e.to_string()))?.join("servers.json"))
}

fn session(app: &AppHandle, id: &str) -> DeployResult<nx_deploy::Session> {
    let profiles = nx_deploy::load_profiles(&servers_file(app)?);
    let profile = profiles.iter().find(|p| p.id == id).ok_or_else(|| nx_deploy::Error::NoServer(id.to_string()))?;
    nx_deploy::Session::open(profile, &nx_deploy::secrets::load(id)?)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> DeployResult<T> + Send + 'static) -> DeployResult<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| nx_deploy::Error::Io(e.to_string()))?
}

#[tauri::command]
fn deploy_profiles(app: AppHandle) -> DeployResult<Vec<nx_deploy::Profile>> {
    Ok(nx_deploy::load_profiles(&servers_file(&app)?))
}

/// Adds or replaces a server. `None` secrets stay as they are; empty ones are removed.
#[tauri::command]
fn deploy_save_profile(app: AppHandle, profile: nx_deploy::Profile, token: Option<String>, rcon_password: Option<String>) -> DeployResult<Vec<nx_deploy::Profile>> {
    let file = servers_file(&app)?;
    let mut profiles = nx_deploy::load_profiles(&file);
    nx_deploy::secrets::store(&profile.id, token.as_deref(), rcon_password.as_deref())?;
    match profiles.iter_mut().find(|p| p.id == profile.id) {
        Some(old) => *old = profile,
        None => profiles.push(profile),
    }
    nx_deploy::save_profiles(&file, &profiles)?;
    Ok(profiles)
}

#[tauri::command]
fn deploy_delete_profile(app: AppHandle, id: String) -> DeployResult<Vec<nx_deploy::Profile>> {
    let file = servers_file(&app)?;
    let profiles: Vec<_> = nx_deploy::load_profiles(&file).into_iter().filter(|p| p.id != id).collect();
    nx_deploy::save_profiles(&file, &profiles)?;
    nx_deploy::secrets::forget(&id)?;
    Ok(profiles)
}

#[tauri::command]
async fn deploy_probe(app: AppHandle, id: String) -> DeployResult<nx_deploy::Probe> {
    blocking(move || session(&app, &id)?.probe()).await
}

/// Current contents of server files, `None` where a file does not exist.
#[tauri::command]
async fn deploy_read(app: AppHandle, id: String, paths: Vec<String>) -> DeployResult<Vec<Option<Vec<u8>>>> {
    blocking(move || {
        let session = session(&app, &id)?;
        paths.iter().map(|p| session.read(p)).collect()
    })
    .await
}

#[tauri::command]
async fn deploy_write(app: AppHandle, id: String, path: String, bytes: Vec<u8>) -> DeployResult<()> {
    blocking(move || session(&app, &id)?.write(&path, &bytes)).await
}

/// Runs a console command through the panel or RCON; returns RCON's reply.
#[tauri::command]
async fn deploy_command(app: AppHandle, id: String, command: String) -> DeployResult<String> {
    blocking(move || session(&app, &id)?.command(&command)).await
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
            list_tree,
            read_file,
            write_file,
            delete_file,
            export_file,
            deploy_profiles,
            deploy_save_profile,
            deploy_delete_profile,
            deploy_probe,
            deploy_read,
            deploy_write,
            deploy_command,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start UI White");
}
