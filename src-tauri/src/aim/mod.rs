//! Aim analysis capture: while a configured aim trainer is the focused window,
//! capture the centre of the screen, detect targets by colour and record raw
//! mouse movement and clicks. Only derived numbers are kept (in memory);
//! frames are discarded after detection. Windows only; other platforms report
//! "unsupported".

pub mod detect;
pub mod recorder;
pub mod steam;
pub mod videofmt;
#[cfg(windows)]
mod win;

use detect::ColorRange;
use recorder::{Batch, Recorder};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

/// The one aim trainer Hone records for now (KovaaK's). Support for others is in
/// progress; until then the capture ignores any other program it's asked for.
pub const KOVAAKS_EXE: &str = "FPSAimTrainer-Win64-Shipping.exe";

/// The games the capture may follow: KovaaK's only, whatever the page asks for.
fn supported_games(mut games: Vec<GameConfig>) -> Vec<GameConfig> {
    games.retain(|g| g.exe.trim().eq_ignore_ascii_case(KOVAAKS_EXE));
    games
}

/// One aim trainer to record.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameConfig {
    /// Process image name, e.g. "FPSAimTrainer-Win64-Shipping.exe" (case-insensitive).
    pub exe: String,
    /// Target colour; None = pick automatically.
    pub color: Option<ColorRange>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AimConfig {
    pub enabled: bool,
    pub games: Vec<GameConfig>,
    /// Frames processed per second (60 by default).
    pub rate_hz: u32,
    /// Share of the game area (width and height) captured around the centre.
    pub crop: f32,
}

impl Default for AimConfig {
    fn default() -> Self {
        Self { enabled: false, games: Vec::new(), rate_hz: 60, crop: 0.5 }
    }
}

/// A finished recording video.
#[derive(Clone, Debug, Serialize)]
pub struct VideoFile {
    /// File name inside the video folder.
    pub name: String,
    /// Full path, for playback.
    pub path: String,
    /// First and last frame, epoch ms.
    pub start: f64,
    pub end: f64,
    pub bytes: u64,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AimStatus {
    /// "off" | "idle" | "recording" | "warning" | "unsupported"
    pub state: String,
    pub game: Option<String>,
    pub message: Option<String>,
    /// Frames processed per second over the last second.
    pub fps: f32,
    /// Average processing time per frame, ms.
    pub process_ms: f32,
    /// The target colour in use (manual or picked automatically).
    pub color: Option<ColorRange>,
}

/// Shared between the commands and the capture worker.
pub struct AimShared {
    pub config: Mutex<AimConfig>,
    pub recorder: Mutex<Recorder>,
    pub status: Mutex<AimStatus>,
    /// Size of the area the crosshair is centred in, and the game being captured.
    pub screen: Mutex<(u32, u32, Option<String>)>,
    /// Number of debug frames still to save.
    pub debug_frames: AtomicU32,
    pub debug_dir: Mutex<Option<std::path::PathBuf>>,
    pub running: AtomicBool,
    pub app: Mutex<Option<AppHandle>>,
}

impl AimShared {
    pub fn new() -> Self {
        Self {
            config: Mutex::new(AimConfig::default()),
            recorder: Mutex::new(Recorder::new(10.0 * 60.0 * 1000.0)),
            status: Mutex::new(AimStatus { state: "off".into(), ..Default::default() }),
            screen: Mutex::new((0, 0, None)),
            debug_frames: AtomicU32::new(0),
            debug_dir: Mutex::new(None),
            running: AtomicBool::new(false),
            app: Mutex::new(None),
        }
    }

    /// Update the status and notify the frontend when it changed meaningfully.
    pub fn set_status(&self, s: AimStatus) {
        let mut cur = self.status.lock().unwrap();
        let changed = cur.state != s.state || cur.game != s.game || cur.message != s.message || cur.color != s.color;
        *cur = s.clone();
        drop(cur);
        if changed {
            if let Some(app) = self.app.lock().unwrap().as_ref() {
                let _ = app.emit("aim-status", s);
            }
        }
    }
}

pub type Aim = Arc<AimShared>;

/// Apply settings; starts or stops the background worker.
#[tauri::command]
pub fn aim_configure(app: AppHandle, aim: State<Aim>, mut config: AimConfig) -> AimStatus {
    *aim.app.lock().unwrap() = Some(app);
    config.games = supported_games(config.games);
    let enabled = config.enabled;
    *aim.config.lock().unwrap() = config;
    if !cfg!(windows) {
        aim.set_status(AimStatus {
            state: "unsupported".into(),
            message: Some("Aim analysis capture is only available on Windows.".into()),
            ..Default::default()
        });
        return aim.status.lock().unwrap().clone();
    }
    if !enabled {
        aim.running.store(false, Ordering::SeqCst);
        aim.recorder.lock().unwrap().clear();
        aim.set_status(AimStatus { state: "off".into(), ..Default::default() });
    } else if !aim.running.swap(true, Ordering::SeqCst) {
        aim.set_status(AimStatus { state: "idle".into(), ..Default::default() });
        #[cfg(windows)]
        win::start(aim.inner().clone());
    }
    aim.status.lock().unwrap().clone()
}

#[tauri::command]
pub fn aim_status(aim: State<Aim>) -> AimStatus {
    aim.status.lock().unwrap().clone()
}

/// Frames and clicks recorded after `since` (ms since epoch).
#[tauri::command]
pub fn aim_take(aim: State<Aim>, since: f64) -> Batch {
    let (frames, clicks) = aim.recorder.lock().unwrap().since(since);
    let (screen_w, screen_h, game) = aim.screen.lock().unwrap().clone();
    Batch { frames, clicks, screen_w, screen_h, game }
}

/// Save the next `count` captured crops (with detections) for tuning. Returns the folder.
#[tauri::command]
pub fn aim_save_debug(app: AppHandle, aim: State<Aim>, count: u32) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("aim-debug");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    *aim.debug_dir.lock().unwrap() = Some(dir.clone());
    aim.debug_frames.store(count.min(30), Ordering::SeqCst);
    Ok(dir.to_string_lossy().into_owned())
}

/// Folder the user picked for videos; None = `aim-video` in the app data folder.
static VIDEO_DIR: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

fn default_video_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("aim-video"))
}

fn video_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = match VIDEO_DIR.lock().unwrap().clone() {
        Some(d) => d,
        None => default_video_dir(app)?,
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("Can't use the video folder {}: {e}", dir.display()))?;
    Ok(dir)
}

// The video folder is chosen here, in a dialog, and remembered here: the webview
// never names it. Its files become playable (asset protocol), so a folder the page
// could name would let script in the page read any files there.

/// Where the chosen folder is remembered (absent = the default folder).
fn saved_dir_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("video-dir.txt"))
}

fn load_saved_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    let text = std::fs::read_to_string(saved_dir_file(app).ok()?).ok()?;
    let dir = text.trim();
    (!dir.is_empty()).then(|| std::path::PathBuf::from(dir))
}

/// Remember `dir` (None = the default folder).
fn save_dir_choice(app: &AppHandle, dir: Option<&std::path::Path>) -> Result<(), String> {
    let file = saved_dir_file(app)?;
    match dir {
        Some(d) => {
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&file, d.to_string_lossy().as_bytes()).map_err(|e| e.to_string())
        }
        None => match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        },
    }
}

/// Whether `dir` already holds videos Hone wrote (for taking over a folder chosen
/// by an earlier version, which kept the choice in the page).
fn holds_hone_videos(dir: &std::path::Path) -> bool {
    std::fs::read_dir(dir)
        .map(|es| es.flatten().any(|e| videofmt::parse_video_name(&e.file_name().to_string_lossy()).is_some()))
        .unwrap_or(false)
}

/// Use `dir` for videos from now on (and let the webview play files in it).
fn use_video_dir(app: &AppHandle, dir: std::path::PathBuf) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Can't use the video folder {}: {e}", dir.display()))?;
    app.asset_protocol_scope().allow_directory(&dir, true).map_err(|e| e.to_string())?;
    let default = default_video_dir(app)?;
    *VIDEO_DIR.lock().unwrap() = (dir != default).then(|| dir.clone());
    remux_old_videos(dir.clone());
    Ok(dir)
}

/// Rewrite videos saved as fragments by earlier versions as regular MP4s (see
/// `steam::progressive`), newest first, in the background. Once per folder per run; a video that is open
/// (playing) can't be replaced and is done next time.
fn remux_old_videos(dir: std::path::PathBuf) {
    static DONE: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());
    {
        let mut done = DONE.lock().unwrap();
        if done.contains(&dir) {
            return;
        }
        done.push(dir.clone());
    }
    std::thread::spawn(move || {
        let Ok(entries) = std::fs::read_dir(&dir) else { return };
        let mut videos: Vec<(u64, std::path::PathBuf)> = entries
            .flatten()
            .filter_map(|e| Some((videofmt::parse_video_name(&e.file_name().to_string_lossy())?.0, e.path())))
            .collect();
        videos.sort_by_key(|v| std::cmp::Reverse(v.0));
        for (_, path) in videos {
            if let Err(e) = steam::remux_file(&path) {
                eprintln!("remux video {}: {e}", path.display());
            }
        }
    });
}

/// Start using the remembered video folder; returns it. `legacy` is the folder an
/// earlier version kept in the page: taken over once, only while nothing is
/// remembered here and only if it already holds Hone's videos.
#[tauri::command]
pub fn aim_set_video_dir(app: AppHandle, legacy: Option<String>) -> Result<String, String> {
    let dir = match load_saved_dir(&app) {
        Some(d) => d,
        None => match legacy.as_deref().map(str::trim).filter(|d| !d.is_empty()).map(std::path::PathBuf::from) {
            Some(d) if holds_hone_videos(&d) && check_video_dir(&d, &system_dirs()).is_ok() => {
                save_dir_choice(&app, Some(&d))?;
                d
            }
            _ => default_video_dir(&app)?,
        },
    };
    let dir = use_video_dir(&app, dir)?;
    remove_leftover_copies(&dir, std::time::Duration::from_secs(60));
    Ok(dir.to_string_lossy().into_owned())
}

/// Delete half-written compressed copies (`<video>.compressing`, see
/// aim_replace_video) left when Hone closed while writing one. Only those older
/// than `min_age`: writing one takes well under a second, so a younger one may be
/// being written right now. Returns how many were deleted.
fn remove_leftover_copies(dir: &std::path::Path, min_age: std::time::Duration) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    let mut removed = 0;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(video) = name.strip_suffix(".compressing") else { continue };
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= min_age);
        if videofmt::parse_video_name(video).is_some() && e.file_type().is_ok_and(|t| t.is_file()) && old && std::fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// The folder in use and its videos, after a change.
#[derive(Clone, Debug, Serialize)]
pub struct VideoDir {
    pub dir: String,
    pub videos: Vec<VideoFile>,
}

/// Ask for a folder for videos (in a dialog), move Hone's videos there and use it
/// from now on. None if cancelled.
#[tauri::command]
pub async fn aim_pick_video_dir(app: AppHandle, window: tauri::WebviewWindow) -> Result<Option<VideoDir>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = window.dialog().file().set_parent(&window).set_title("Select a folder for recording videos").blocking_pick_folder();
    let Some(picked) = picked else { return Ok(None) };
    let to = picked.into_path().map_err(|e| e.to_string())?;
    check_video_dir(&to, &system_dirs())?;
    move_videos_to(&app, to).map(Some)
}

/// Windows' own folders (videos must not go there).
fn system_dirs() -> Vec<std::path::PathBuf> {
    ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"]
        .iter()
        .filter_map(|v| std::env::var_os(v))
        .map(std::path::PathBuf::from)
        .collect()
}

/// Whether `dir` is a sensible place for Hone's videos: not a whole drive, not
/// inside Windows' own folders or Steam's recordings (Steam deletes from there),
/// and Hone can write to it. The error says why not.
fn check_video_dir(dir: &std::path::Path, system: &[std::path::PathBuf]) -> Result<(), String> {
    let no = |why: &str| Err(format!("Hone can't keep videos in {}: {why} Pick another folder.", dir.display()));
    if !dir.is_absolute() {
        return no("it isn't a full path.");
    }
    if dir.parent().is_none() {
        return no("that's a whole drive.");
    }
    let lower = |p: &std::path::Path| p.to_string_lossy().to_lowercase();
    let inside = |root: &std::path::Path| {
        let (d, r) = (lower(dir), lower(root));
        d == r || d.starts_with(&format!("{}{}", r.trim_end_matches(['\\', '/']), std::path::MAIN_SEPARATOR))
    };
    if system.iter().any(|s| inside(s)) {
        return no("it's one of Windows' own folders.");
    }
    if dir.components().any(|c| c.as_os_str().eq_ignore_ascii_case("gamerecordings")) {
        return no("it's inside Steam's recordings, which Steam clears out.");
    }
    if std::fs::symlink_metadata(dir).is_ok_and(|m| m.file_type().is_symlink()) {
        return no("it's a link to another folder.");
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("Can't use {}: {e}", dir.display()))?;
    let probe = dir.join(".hone-write-test");
    std::fs::write(&probe, b"").map_err(|_| format!("Hone can't write to {}. Pick another folder.", dir.display()))?;
    let _ = std::fs::remove_file(probe);
    Ok(())
}

/// Move Hone's videos back to the default folder and use it from now on.
#[tauri::command]
pub async fn aim_reset_video_dir(app: AppHandle) -> Result<VideoDir, String> {
    let to = default_video_dir(&app)?;
    move_videos_to(&app, to)
}

/// Move Hone's videos into `to`, all or nothing, then use and remember it.
fn move_videos_to(app: &AppHandle, to: std::path::PathBuf) -> Result<VideoDir, String> {
    let from = video_dir(app)?;
    std::fs::create_dir_all(&to).map_err(|e| format!("Can't use the video folder {}: {e}", to.display()))?;
    let same = std::fs::canonicalize(&from).ok() == std::fs::canonicalize(&to).ok();
    if !same {
        // All or nothing: if one can't be moved (e.g. it's playing), put back the
        // ones already moved, so every recording still finds its video.
        let mut moved: Vec<(std::path::PathBuf, std::path::PathBuf)> = Vec::new();
        for v in aim_videos(app.clone())? {
            let (src, dst) = (std::path::PathBuf::from(&v.path), to.join(&v.name));
            if let Err(e) = move_file(&src, &dst) {
                for (src, dst) in moved.iter().rev() {
                    if let Err(back) = move_file(dst, src) {
                        eprintln!("move video back {}: {back}", dst.display());
                    }
                }
                return Err(format!("{e} Nothing was moved."));
            }
            moved.push((src, dst));
        }
    }
    let default = default_video_dir(app)?;
    save_dir_choice(app, (to != default).then_some(to.as_path()))?;
    let dir = use_video_dir(app, to)?;
    Ok(VideoDir { dir: dir.to_string_lossy().into_owned(), videos: aim_videos(app.clone())? })
}

/// Rename, or copy and delete when the folders are on different drives.
fn move_file(from: &std::path::Path, to: &std::path::Path) -> Result<(), String> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    std::fs::copy(from, to).map_err(|e| format!("Couldn't move {}: {e}.", from.display()))?;
    std::fs::remove_file(from).map_err(|e| {
        // The original stays (e.g. it's open): drop the copy rather than keep two.
        let _ = std::fs::remove_file(to);
        format!("Couldn't move {}: {e}.", from.display())
    })
}

/// Finished recording videos, oldest first.
#[tauri::command]
pub fn aim_videos(app: AppHandle) -> Result<Vec<VideoFile>, String> {
    let dir = video_dir(&app)?;
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if let Some((start, end)) = videofmt::parse_video_name(&name) {
            out.push(VideoFile {
                path: e.path().to_string_lossy().into_owned(),
                name,
                start: start as f64,
                end: end as f64,
                bytes: e.metadata().map(|m| m.len()).unwrap_or(0),
            });
        }
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    Ok(out)
}

/// Delete one finished video by file name (only names Hone writes are accepted).
#[tauri::command]
pub fn aim_delete_video(app: AppHandle, name: String) -> Result<(), String> {
    if videofmt::parse_video_name(&name).is_none() {
        return Err("not a recording video".into());
    }
    match std::fs::remove_file(video_dir(&app)?.join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Replace a video with a smaller copy of it (compressed in the page). The copy is
/// the raw request body (not JSON, which would make it several times larger), the
/// file name the `name` header (only names Hone writes). Returns the new size.
/// Fails, leaving the video as it was, if it can't be replaced (e.g. it's open).
#[tauri::command]
pub fn aim_replace_video(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Expected the video's bytes.".into()) };
    let name = request.headers().get("name").and_then(|v| v.to_str().ok()).ok_or("Missing the video's name.")?;
    if videofmt::parse_video_name(name).is_none() {
        return Err("not a recording video".into());
    }
    let dir = video_dir(&app)?;
    let path = dir.join(name);
    if !path.exists() {
        return Err("The video is gone.".into());
    }
    // Written beside it, then swapped in: never a half-written video.
    let tmp = dir.join(format!("{name}.compressing"));
    std::fs::write(&tmp, bytes).map_err(|e| format!("Couldn't write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Couldn't replace {name}: {e}")
    })?;
    Ok(bytes.len() as u64)
}

/// Delete all finished videos.
#[tauri::command]
pub fn aim_delete_all_videos(app: AppHandle) -> Result<(), String> {
    for v in aim_videos(app.clone())? {
        let _ = std::fs::remove_file(&v.path);
    }
    Ok(())
}

fn steam_roots(folder: Option<String>) -> Vec<std::path::PathBuf> {
    match folder.filter(|f| !f.trim().is_empty()) {
        Some(f) => steam::resolve_root(std::path::Path::new(f.trim())).into_iter().collect(),
        None => steam::find_roots(),
    }
}

/// Steam Game Recording folders: `folder` if given (the user picked it), else found.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamInfo {
    pub roots: Vec<String>,
    /// When Steam last wrote footage, epoch ms.
    pub newest: Option<f64>,
}

#[tauri::command]
pub async fn aim_steam_info(folder: Option<String>) -> SteamInfo {
    let roots = steam_roots(folder);
    SteamInfo { newest: steam::newest_write(&roots), roots: roots.iter().map(|r| r.to_string_lossy().into_owned()).collect() }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamClip {
    /// "ready" | "pending" (Steam is still writing it) | "none"
    pub status: String,
    pub video: Option<VideoFile>,
    /// Why there is no video (status "none").
    pub reason: Option<String>,
    /// Footage Steam has, epoch ms ranges (status "none").
    pub spans: Vec<(f64, f64)>,
}

/// Copy Steam's footage of `start`..`end` (epoch ms) into Hone's video folder.
#[tauri::command]
pub async fn aim_steam_clip(app: AppHandle, folder: Option<String>, start: f64, end: f64) -> Result<SteamClip, String> {
    let roots = steam_roots(folder);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0);
    Ok(match steam::make_clip(&roots, start, end, &video_dir(&app)?, now)? {
        steam::Clip::Ready { path, start, end, bytes } => SteamClip {
            status: "ready".into(),
            video: Some(VideoFile {
                name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                path: path.to_string_lossy().into_owned(),
                start,
                end,
                bytes,
            }),
            reason: None,
            spans: Vec::new(),
        },
        steam::Clip::Pending => SteamClip { status: "pending".into(), video: None, reason: None, spans: Vec::new() },
        steam::Clip::None(w) => SteamClip { status: "none".into(), video: None, reason: Some(w.reason), spans: w.spans },
    })
}

/// Write a BGRA crop as a 32-bit BMP (no image crate needed).
pub fn write_bmp(path: &std::path::Path, img: &detect::Image) -> std::io::Result<()> {
    let (w, h) = (img.width as u32, img.height as u32);
    let size = 54 + w * h * 4;
    let mut out = Vec::with_capacity(size as usize);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(w as i32).to_le_bytes());
    out.extend_from_slice(&(-(h as i32)).to_le_bytes()); // top-down
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&[0; 24]);
    for y in 0..img.height {
        out.extend_from_slice(&img.data[y * img.stride..y * img.stride + img.width * 4]);
    }
    std::fs::write(path, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_bmp() {
        let data = vec![10u8; 4 * 3 * 2];
        let img = detect::Image { data: &data, width: 3, height: 2, stride: 12 };
        let path = std::env::temp_dir().join(format!("hone-bmp-{}.bmp", std::process::id()));
        write_bmp(&path, &img).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[0..2], b"BM");
        assert_eq!(bytes.len(), 54 + 24);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn refuses_unsafe_video_folders() {
        let root = std::env::temp_dir().join(format!("hone-vcheck-{}", std::process::id()));
        let windows = root.join("Windows");
        let sys = vec![windows.clone()];
        assert!(check_video_dir(&root.join("Videos").join("Hone"), &sys).is_ok());
        assert!(check_video_dir(&windows, &sys).is_err());
        assert!(check_video_dir(&windows.join("System32"), &sys).is_err());
        // Only inside, not a folder whose name merely starts the same.
        assert!(check_video_dir(&root.join("WindowsStuff"), &sys).is_ok());
        assert!(check_video_dir(&root.join("Steam").join("gamerecordings").join("x"), &sys).is_err());
        assert!(check_video_dir(std::path::Path::new("relative"), &sys).is_err());
        let drive = std::path::Path::new(if cfg!(windows) { "C:\\" } else { "/" });
        assert!(check_video_dir(drive, &sys).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removes_only_leftover_copies() {
        let dir = std::env::temp_dir().join(format!("hone-leftover-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let video = "1700000000000-1700000060000.mp4";
        for f in [video.to_string(), format!("{video}.compressing"), "notes.compressing".into()] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        // Too new: may be being written.
        assert_eq!(remove_leftover_copies(&dir, std::time::Duration::from_secs(60)), 0);
        assert_eq!(remove_leftover_copies(&dir, std::time::Duration::ZERO), 1);
        assert!(dir.join(video).exists());
        assert!(!dir.join(format!("{video}.compressing")).exists());
        assert!(dir.join("notes.compressing").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn follows_only_kovaaks() {
        let g = |exe: &str| GameConfig { exe: exe.into(), color: None };
        let kept = supported_games(vec![g("AimLab_tb.exe"), g("fpsaimtrainer-win64-shipping.exe"), g("cmd.exe"), g("")]);
        assert_eq!(kept.len(), 1);
        assert!(kept[0].exe.eq_ignore_ascii_case(KOVAAKS_EXE));
    }

    #[test]
    fn takes_over_only_folders_with_hone_videos() {
        let dir = std::env::temp_dir().join(format!("hone-vdir-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        assert!(!holds_hone_videos(&dir));
        std::fs::write(dir.join("1700000000000-1700000060000.mp4"), b"x").unwrap();
        assert!(holds_hone_videos(&dir));
        assert!(!holds_hone_videos(&dir.join("missing")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn config_round_trips_as_camel_case() {
        let json = r#"{"enabled":true,"games":[{"exe":"a.exe","color":null}],"rateHz":60,"crop":0.5}"#;
        let c: AimConfig = serde_json::from_str(json).unwrap();
        assert!(c.enabled && c.games[0].exe == "a.exe" && c.rate_hz == 60);
        // Missing fields take their defaults.
        let d: AimConfig = serde_json::from_str("{}").unwrap();
        assert!(d.rate_hz == 60 && !d.enabled);
    }
}
