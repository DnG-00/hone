mod aim;
mod stats;
mod steam;

use notify_debouncer_mini::Debouncer;
use notify_debouncer_mini::notify::RecommendedWatcher;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// The active folder watcher. Replacing it drops (and stops) the old one.
#[derive(Default)]
struct Watcher(Mutex<Option<Debouncer<RecommendedWatcher>>>);

/// Locate the KovaaK's stats folder through Steam.
#[tauri::command]
fn detect_stats_dir() -> Option<String> {
    steam::find_stats_dir().map(|p| p.to_string_lossy().into_owned())
}

/// Names of all stats CSVs in `dir`.
#[tauri::command]
fn list_stats_files(dir: String) -> Result<Vec<String>, String> {
    let dir = PathBuf::from(dir);
    stats::check_dir(&dir)?;
    stats::list(&dir).map_err(|e| e.to_string())
}

/// Whether `dir` is KovaaK's stats folder; the error says why not.
#[tauri::command]
fn check_stats_dir(dir: String) -> Result<(), String> {
    stats::check_dir(&PathBuf::from(dir))
}

/// Contents of the named stats files in `dir`.
#[tauri::command]
async fn read_stats_files(dir: String, names: Vec<String>) -> Result<Vec<stats::StatsFile>, String> {
    let dir = PathBuf::from(dir);
    stats::check_dir(&dir)?;
    Ok(stats::read(&dir, names))
}

fn theme_ext(path: &std::path::Path, allowed: &[&str]) -> Result<(), String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if allowed.contains(&ext.as_str()) { Ok(()) } else { Err(format!("Only {} files are supported.", allowed.join("/"))) }
}

// Files outside Hone's own folders are only read or written where the user
// picked them, in a dialog opened here: the webview never hands Rust a path to
// read or write, so script in the page can't reach other files.

/// Ask where to save a file of one of `exts`, suggesting `name` (without folder
/// parts); None if cancelled.
fn ask_save_path(window: &WebviewWindow, title: &str, name: &str, filter: &str, exts: &[&str]) -> Result<Option<PathBuf>, String> {
    let picked = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .set_file_name(name.replace(['/', '\\'], "_"))
        .add_filter(filter, exts)
        .blocking_save_file();
    let Some(file) = picked else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    theme_ext(&path, exts)?;
    Ok(Some(path))
}

#[derive(serde::Serialize)]
struct PickedText {
    name: String,
    text: String,
}

/// Ask for a theme file (.json or .css, up to 1 MB) and read it; None if cancelled.
#[tauri::command]
async fn pick_theme_file(window: WebviewWindow) -> Result<Option<PickedText>, String> {
    let picked = window.dialog().file().set_parent(&window).set_title("Import a theme").add_filter("Theme", &["json", "css"]).blocking_pick_file();
    let Some(file) = picked else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    theme_ext(&path, &["json", "css"])?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 1 << 20 {
        return Err("The file is too large for a theme.".into());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "theme".into());
    Ok(Some(PickedText { name, text }))
}

/// Ask where to save a theme (.json) and write it; false if cancelled.
#[tauri::command]
async fn save_theme_file(window: WebviewWindow, name: String, contents: String) -> Result<bool, String> {
    let Some(path) = ask_save_path(&window, "Export theme", &name, "Theme", &["json"])? else { return Ok(false) };
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Save paths picked for video exports, each usable once, by token.
#[derive(Default)]
struct SaveGrants {
    next: AtomicU64,
    paths: Mutex<HashMap<u64, PathBuf>>,
}

/// Ask where to save an exported video (.mp4). Returns a one-time token for
/// write_video_file (the video is rendered after this), or None if cancelled.
#[tauri::command]
async fn pick_video_path(window: WebviewWindow, grants: State<'_, SaveGrants>, name: String) -> Result<Option<u64>, String> {
    let Some(path) = ask_save_path(&window, "Export video", &name, "MP4 video", &["mp4"])? else { return Ok(None) };
    let token = grants.next.fetch_add(1, Ordering::SeqCst) + 1;
    grants.paths.lock().unwrap().insert(token, path);
    Ok(Some(token))
}

/// Write an exported video to the path picked with pick_video_path. The video is
/// the raw request body (not JSON, which would make it several times larger);
/// the token is the `token` header, and is used up.
#[tauri::command]
fn write_video_file(request: tauri::ipc::Request<'_>, grants: State<SaveGrants>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Expected the video's bytes.".into()) };
    let token: u64 = request.headers().get("token").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("Missing the save token.")?;
    let path = grants.paths.lock().unwrap().remove(&token).ok_or("Pick where to save the video first.")?;
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save {}: {e}", path.display()))
}

/// Start watching `dir`; stops any previous watcher.
#[tauri::command]
fn watch_stats_dir(app: AppHandle, watcher: State<Watcher>, dir: String) -> Result<(), String> {
    let dir = PathBuf::from(dir);
    stats::check_dir(&dir)?;
    let debouncer = stats::watch(app, &dir).map_err(|e| e.to_string())?;
    *watcher.0.lock().unwrap() = Some(debouncer);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Watcher::default())
        .manage(SaveGrants::default())
        .manage(std::sync::Arc::new(aim::AimShared::new()))
        .invoke_handler(tauri::generate_handler![
            detect_stats_dir,
            list_stats_files,
            check_stats_dir,
            read_stats_files,
            watch_stats_dir,
            pick_theme_file,
            save_theme_file,
            pick_video_path,
            write_video_file,
            aim::aim_configure,
            aim::aim_status,
            aim::aim_take,
            aim::aim_save_debug,
            aim::aim_videos,
            aim::aim_delete_video,
            aim::aim_replace_video,
            aim::aim_delete_all_videos,
            aim::aim_set_video_dir,
            aim::aim_pick_video_dir,
            aim::aim_reset_video_dir,
            aim::aim_steam_info,
            aim::aim_steam_clip
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hone");
}
