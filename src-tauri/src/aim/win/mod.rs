//! Windows-only parts of aim capture: which window is focused, screen capture
//! (DXGI Desktop Duplication) and raw mouse input. Two threads per session:
//! `aim-input` (raw mouse) and `aim-capture` (focus polling, capture, detection).

mod capture;
mod input;

use super::{Aim, GameConfig, WindowInfo};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::{ClientToScreen, HMONITOR, MONITOR_DEFAULTTONEAREST, MonitorFromWindow};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClientRect, GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsWindowVisible,
};
use windows::core::{BOOL, PWSTR};

/// Bumped on every start, so threads from an earlier start stop.
static GENERATION: AtomicU32 = AtomicU32::new(0);
/// True while a configured game is the foreground window (input is only recorded then).
static FOCUSED: AtomicBool = AtomicBool::new(false);
/// Raw mouse counts since the last captured frame.
static DX: AtomicI32 = AtomicI32::new(0);
static DY: AtomicI32 = AtomicI32::new(0);
/// Left button held, and when it was last pressed (f64 ms, as bits): whether you're shooting.
static LEFT_HELD: AtomicBool = AtomicBool::new(false);
static LAST_DOWN: AtomicU64 = AtomicU64::new(0);
/// Where the input thread pushes clicks.
static INPUT_AIM: Mutex<Option<Aim>> = Mutex::new(None);

/// Wall-clock time in ms since the Unix epoch.
pub fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn alive(aim: &Aim, generation: u32) -> bool {
    aim.running.load(Ordering::SeqCst) && GENERATION.load(Ordering::SeqCst) == generation
}

pub fn start(aim: Aim) {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    *INPUT_AIM.lock().unwrap() = Some(aim.clone());
    let a = aim.clone();
    let _ = std::thread::Builder::new().name("aim-input".into()).spawn(move || input::run(a, generation));
    let _ = std::thread::Builder::new().name("aim-capture".into()).spawn(move || capture::run(aim, generation));
}

/// The configured game that has focus, with its client area in screen pixels.
pub struct Focus {
    pub exe: String,
    pub game: GameConfig,
    pub client: RECT,
    pub monitor: HMONITOR,
}

fn process_name(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let r = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(h);
        r.ok()?;
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/']).next().map(str::to_string)
    }
}

fn window_pid(hwnd: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

pub fn focused_game(games: &[GameConfig]) -> Option<Focus> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return None;
        }
        let exe = process_name(window_pid(hwnd))?;
        let game = games.iter().find(|g| g.exe.trim().eq_ignore_ascii_case(&exe))?.clone();
        let mut rc = RECT::default();
        GetClientRect(hwnd, &mut rc).ok()?;
        let mut tl = POINT { x: 0, y: 0 };
        if !ClientToScreen(hwnd, &mut tl).as_bool() {
            return None;
        }
        let client = RECT { left: tl.x, top: tl.y, right: tl.x + rc.right, bottom: tl.y + rc.bottom };
        if client.right - client.left < 64 || client.bottom - client.top < 64 {
            return None; // minimised
        }
        Some(Focus { exe, game, client, monitor: MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) })
    }
}

unsafe extern "system" fn enum_cb(hwnd: HWND, lp: LPARAM) -> BOOL {
    unsafe {
        let out = &mut *(lp.0 as *mut Vec<WindowInfo>);
        if IsWindowVisible(hwnd).as_bool() {
            let len = GetWindowTextLengthW(hwnd);
            let pid = window_pid(hwnd);
            if len > 0 && pid != std::process::id() {
                let mut buf = vec![0u16; len as usize + 1];
                let n = GetWindowTextW(hwnd, &mut buf).max(0) as usize;
                if let Some(exe) = process_name(pid) {
                    if !out.iter().any(|w| w.exe.eq_ignore_ascii_case(&exe)) {
                        out.push(WindowInfo { exe, title: String::from_utf16_lossy(&buf[..n]) });
                    }
                }
            }
        }
        BOOL(1)
    }
}

/// Visible top-level windows of other programs, one per executable.
pub fn list_windows() -> Vec<WindowInfo> {
    let mut out: Vec<WindowInfo> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(enum_cb), LPARAM(&mut out as *mut _ as isize));
    }
    out.sort_by_key(|w| w.exe.to_lowercase());
    out
}
