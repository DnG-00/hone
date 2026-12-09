mod aim;
mod stats;
mod steam;

use notify_debouncer_mini::Debouncer;
use notify_debouncer_mini::notify::RecommendedWatcher;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, State};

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
    stats::list(&PathBuf::from(dir)).map_err(|e| e.to_string())
}

/// Contents of the named stats files in `dir`.
#[tauri::command]
async fn read_stats_files(dir: String, names: Vec<String>) -> Vec<stats::StatsFile> {
    stats::read(&PathBuf::from(dir), names)
}

fn theme_ext(path: &std::path::Path, allowed: &[&str]) -> Result<(), String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if allowed.contains(&ext.as_str()) { Ok(()) } else { Err(format!("Only {} files are supported.", allowed.join("/"))) }
}

/// Read a theme file the user picked (.json or .css, up to 1 MB).
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    theme_ext(&path, &["json", "css"])?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 1 << 20 {
        return Err("The file is too large for a theme.".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Write an exported theme to the .json path the user picked.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    theme_ext(&path, &["json"])?;
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

/// Write an exported video to the .mp4 path the user picked. The video is the raw
/// request body (not JSON, which would make it several times larger); the path is
/// the percent-encoded `path` header.
#[tauri::command]
fn write_video_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Expected the video's bytes.".into()) };
    let header = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("Missing the file path.")?;
    let path = PathBuf::from(percent_encoding::percent_decode_str(header).decode_utf8().map_err(|e| e.to_string())?.into_owned());
    theme_ext(&path, &["mp4"])?;
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save {}: {e}", path.display()))
}

/// Start watching `dir`; stops any previous watcher.
#[tauri::command]
fn watch_stats_dir(app: AppHandle, watcher: State<Watcher>, dir: String) -> Result<(), String> {
    let debouncer = stats::watch(app, &PathBuf::from(dir)).map_err(|e| e.to_string())?;
    *watcher.0.lock().unwrap() = Some(debouncer);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Watcher::default())
        .manage(std::sync::Arc::new(aim::AimShared::new()))
        .invoke_handler(tauri::generate_handler![
            detect_stats_dir,
            list_stats_files,
            read_stats_files,
            watch_stats_dir,
            read_text_file,
            write_text_file,
            write_video_file,
            aim::aim_configure,
            aim::aim_status,
            aim::aim_take,
            aim::aim_list_windows,
            aim::aim_save_debug,
            aim::aim_videos,
            aim::aim_delete_video,
            aim::aim_delete_all_videos,
            aim::aim_set_video_dir,
            aim::aim_move_videos,
            aim::aim_steam_info,
            aim::aim_steam_clip
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hone");
}
