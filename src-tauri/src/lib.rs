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
        .manage(Watcher::default())
        .manage(std::sync::Arc::new(aim::AimShared::new()))
        .invoke_handler(tauri::generate_handler![
            detect_stats_dir,
            list_stats_files,
            read_stats_files,
            watch_stats_dir,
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
