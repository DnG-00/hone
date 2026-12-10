//! Display capture with DXGI Desktop Duplication (like OBS "Display Capture"),
//! so it works while the game runs fullscreen with fullscreen optimisations.
//!
//! Cost control:
//! - only the centre of the game's client area is copied, on the GPU, into a
//!   ring of 3 small staging textures; full frames are never read back;
//! - the oldest copy is mapped with DO_NOT_WAIT, so the CPU never stalls the GPU;
//! - detection runs on every 2nd pixel, at most `rate_hz` times per second, on a
//!   below-normal-priority thread; if it runs over budget the rate is lowered.

use super::{DX, DY, FOCUSED, Focus, alive, focused_game, now_ms};
use crate::aim::detect::{self, ColorRange, ColourChooser, Image, ManualColour, Tracker};
use crate::aim::recorder::Frame;
use crate::aim::{Aim, AimStatus, write_bmp};
use std::collections::VecDeque;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HMODULE, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BOX, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_FLAG_DO_NOT_WAIT, D3D11_MAP_READ,
    D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING, D3D11CreateDevice,
    ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT, DXGI_ERROR_WAS_STILL_DRAWING,
    DXGI_OUTDUPL_FRAME_INFO, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource,
};
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
use windows::core::Interface;

const STEP: usize = 2;
const RING: usize = 3;
/// Tracker: max on-screen movement of a target between frames, as a share of the
/// crop width (flicks move every target on screen a long way in one frame).
const MAX_JUMP_SHARE: f32 = 0.3;

const NO_FRAMES: &str = "The game is focused but the screen isn't updating. If it runs in exclusive \
fullscreen, turn on fullscreen optimisations for it (exe Properties → Compatibility) or use borderless.";
const BLACK: &str = "Captured frames are black. The game may use exclusive fullscreen: turn on fullscreen \
optimisations for it (exe Properties → Compatibility) or use borderless.";
const MANUAL_REPLACED: &str = "The target colour set for this game isn't on what you aim at, so a detected \
colour is used instead. Check the colour in Aim settings, or set it to Auto.";
const MANUAL_NOT_FOUND: &str = "The target colour set for this game isn't found where you aim. Check the colour \
in Aim settings, or set it to Auto.";
/// A frame within this long (ms) of pressing the button counts as shooting.
const SHOOT_MS: f64 = 300.0;
/// Colours are checked within this many pixels of the crosshair.
const AROUND_PX: usize = 200;
/// On a target: the crosshair within this share of the crop width outside its edge.
const NEAR_SHARE: f32 = 0.015;
const NO_COLOUR: &str = "No targets found yet. If targets are on screen, set the target colour for this game.";

/// A duplicated monitor.
struct Dup {
    monitor: HMONITOR,
    /// The monitor's top-left on the virtual desktop.
    origin: (i32, i32),
    size: (i32, i32),
    device: ID3D11Device,
    ctx: ID3D11DeviceContext,
    dup: IDXGIOutputDuplication,
}

/// Staging textures for one crop rectangle.
struct Crop {
    /// Crop in screen pixels.
    rect: RECT,
    /// Crop relative to the monitor's top-left, for the GPU copy.
    src: D3D11_BOX,
    /// Crop top-left relative to the crosshair (centre of the client area).
    origin: (f32, f32),
    textures: Vec<ID3D11Texture2D>,
    next: usize,
    /// Slots copied but not yet read: (slot, wall time, mouse dx, dy).
    pending: VecDeque<(usize, f64, i32, i32)>,
}

fn open(monitor: HMONITOR) -> windows::core::Result<Dup> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut i = 0;
        // EnumAdapters1 fails (DXGI_ERROR_NOT_FOUND) after the last adapter, ending the search.
        loop {
            let adapter = factory.EnumAdapters1(i)?;
            let mut j = 0;
            while let Ok(output) = adapter.EnumOutputs(j) {
                let desc = output.GetDesc()?;
                if desc.Monitor == monitor {
                    let mut device = None;
                    let mut ctx = None;
                    D3D11CreateDevice(
                        &adapter,
                        D3D_DRIVER_TYPE_UNKNOWN,
                        HMODULE::default(),
                        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                        None,
                        D3D11_SDK_VERSION,
                        Some(&mut device),
                        None,
                        Some(&mut ctx),
                    )?;
                    let device = device.ok_or_else(windows::core::Error::empty)?;
                    let ctx = ctx.ok_or_else(windows::core::Error::empty)?;
                    let output1: IDXGIOutput1 = output.cast()?;
                    let dup = output1.DuplicateOutput(&device)?;
                    let r = desc.DesktopCoordinates;
                    return Ok(Dup {
                        monitor,
                        origin: (r.left, r.top),
                        size: (r.right - r.left, r.bottom - r.top),
                        device,
                        ctx,
                        dup,
                    });
                }
                j += 1;
            }
            i += 1;
        }
    }
}

/// The centre `share` of the client area, clipped to the monitor.
fn crop_rect(client: &RECT, share: f32, dup: &Dup) -> Option<RECT> {
    let (cw, ch) = (client.right - client.left, client.bottom - client.top);
    let (cx, cy) = (client.left + cw / 2, client.top + ch / 2);
    let share = share.clamp(0.1, 1.0);
    let (w, h) = ((cw as f32 * share) as i32 & !1, (ch as f32 * share) as i32 & !1);
    let r = RECT {
        left: (cx - w / 2).max(dup.origin.0),
        top: (cy - h / 2).max(dup.origin.1),
        right: (cx + w / 2).min(dup.origin.0 + dup.size.0),
        bottom: (cy + h / 2).min(dup.origin.1 + dup.size.1),
    };
    (r.right - r.left >= 16 && r.bottom - r.top >= 16).then_some(r)
}

fn make_crop(dup: &Dup, rect: RECT, client: &RECT) -> windows::core::Result<Crop> {
    let (w, h) = ((rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32);
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w,
        Height: h,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_STAGING,
        BindFlags: 0,
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        MiscFlags: 0,
    };
    let mut textures = Vec::with_capacity(RING);
    for _ in 0..RING {
        let mut t = None;
        unsafe { dup.device.CreateTexture2D(&desc, None, Some(&mut t))? };
        textures.push(t.ok_or_else(windows::core::Error::empty)?);
    }
    let cx = (client.left + client.right) as f32 / 2.0;
    let cy = (client.top + client.bottom) as f32 / 2.0;
    Ok(Crop {
        rect,
        src: D3D11_BOX {
            left: (rect.left - dup.origin.0) as u32,
            top: (rect.top - dup.origin.1) as u32,
            front: 0,
            right: (rect.right - dup.origin.0) as u32,
            bottom: (rect.bottom - dup.origin.1) as u32,
            back: 1,
        },
        origin: (rect.left as f32 - cx, rect.top as f32 - cy),
        textures,
        next: 0,
        pending: VecDeque::new(),
    })
}

/// Per-session detection state.
struct Detector {
    tracker: Tracker,
    /// Colour picked automatically (when the game has none set), until `chooser` knows better.
    auto: Option<ColorRange>,
    /// Checks colours against what you aim at; overrides `auto`, and checks a manual colour.
    chooser: ColourChooser,
    manual: ManualColour,
    shooting_frames: u32,
    last_target: f64,
    last_frame: f64,
    dark_frames: u32,
    debug_index: u32,
}

impl Detector {
    fn new() -> Self {
        Self {
            tracker: Tracker::default(),
            auto: None,
            chooser: ColourChooser::default(),
            manual: ManualColour::Ok,
            shooting_frames: 0,
            last_target: now_ms(), last_frame: now_ms(), dark_frames: 0, debug_index: 0 }
    }
}

/// Mean of the brightest channel on a coarse grid (0-255).
fn brightness(img: &Image) -> f32 {
    let (mut sum, mut n) = (0u64, 0u64);
    for y in (0..img.height).step_by(8) {
        for x in (0..img.width).step_by(8) {
            let i = y * img.stride + x * 4;
            sum += img.data[i].max(img.data[i + 1]).max(img.data[i + 2]) as u64;
            n += 1;
        }
    }
    if n == 0 { 0.0 } else { sum as f32 / n as f32 }
}

/// Read the oldest finished copy, detect targets and record the frame.
/// Returns false when the copy isn't finished yet.
fn process(aim: &Aim, dup: &Dup, crop: &mut Crop, det: &mut Detector, focus: &Focus, wait: bool) -> bool {
    let Some(&(slot, t, dx, dy)) = crop.pending.front() else { return false };
    let tex = &crop.textures[slot];
    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
    let flags = if wait { 0 } else { D3D11_MAP_FLAG_DO_NOT_WAIT.0 as u32 };
    match unsafe { dup.ctx.Map(tex, 0, D3D11_MAP_READ, flags, Some(&mut mapped)) } {
        Ok(()) => {}
        Err(e) if e.code() == DXGI_ERROR_WAS_STILL_DRAWING => return false,
        Err(_) => {
            crop.pending.pop_front();
            return false;
        }
    }
    crop.pending.pop_front();
    let (w, h) = ((crop.rect.right - crop.rect.left) as usize, (crop.rect.bottom - crop.rect.top) as usize);
    let stride = mapped.RowPitch as usize;
    let data = unsafe { std::slice::from_raw_parts(mapped.pData as *const u8, stride * h) };
    let img = Image { data, width: w, height: h, stride };

    det.last_frame = t;
    if brightness(&img) < 2.0 {
        det.dark_frames += 1;
    } else {
        det.dark_frames = 0;
    }
    // While you shoot, the target is at your crosshair: check the colours there
    // (every third such frame, to keep the cost down).
    let shooting = super::LEFT_HELD.load(Ordering::Relaxed) || t - f64::from_bits(super::LAST_DOWN.load(Ordering::Relaxed)) < SHOOT_MS;
    if shooting {
        det.shooting_frames += 1;
        if det.shooting_frames.is_multiple_of(3) {
            let (cx, cy) = ((-crop.origin.0).max(0.0) as usize, (-crop.origin.1).max(0.0) as usize);
            let r = AROUND_PX.min(w / 2).min(h / 2);
            if cx >= r && cy >= r && cx + r <= w && cy + r <= h {
                let around = Image { data: &data[(cy - r) * stride + (cx - r) * 4..], width: 2 * r, height: 2 * r, stride };
                let near = w as f32 * NEAR_SHARE;
                det.chooser.observe(&around, (-(r as f32), -(r as f32)), STEP, near, focus.game.color);
            }
        }
    }
    let (chosen, manual) = det.chooser.choice(focus.game.color);
    det.manual = manual;
    let range = chosen.or_else(|| {
        if det.auto.is_none() {
            det.auto = detect::dominant_hue(&img, 4);
        }
        det.auto
    });
    let targets = match range {
        Some(r) => det.tracker.update(&detect::detect_targets(&img, &r, STEP, crop.origin), w as f32 * MAX_JUMP_SHARE),
        None => Vec::new(),
    };
    if !targets.is_empty() {
        det.last_target = t;
    } else if focus.game.color.is_none() && t - det.last_target > 5000.0 {
        // The automatic colour finds nothing any more: pick again.
        det.auto = None;
        det.last_target = t;
    }

    if aim.debug_frames.load(Ordering::SeqCst) > 0 {
        det.debug_index += 1;
        if det.debug_index.is_multiple_of(10) {
            aim.debug_frames.fetch_sub(1, Ordering::SeqCst);
            if let Some(dir) = aim.debug_dir.lock().unwrap().clone() {
                let name = format!("frame-{}", t as u64);
                let _ = write_bmp(&dir.join(format!("{name}.bmp")), &img);
                let info = serde_json::json!({
                    "game": focus.exe, "crop": [crop.rect.left, crop.rect.top, crop.rect.right, crop.rect.bottom],
                    "cropOriginFromCrosshair": [crop.origin.0, crop.origin.1], "step": STEP,
                    "color": range, "targets": targets,
                });
                let _ = std::fs::write(dir.join(format!("{name}.json")), info.to_string());
            }
        }
    }
    unsafe { dup.ctx.Unmap(tex, 0) };
    aim.recorder.lock().unwrap().push_frame(Frame { t, targets, dx, dy });
    true
}

pub fn run(aim: Aim, generation: u32) {
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
    let mut dup: Option<Dup> = None;
    let mut crop: Option<Crop> = None;
    let mut det = Detector::new();
    // The game `det` learned its colours on: alt-tabbing away and back keeps them.
    let mut det_exe: Option<String> = None;
    let mut focus: Option<Focus> = None;
    let mut last_focus_check = Instant::now() - Duration::from_secs(1);
    let mut last_copy = Instant::now();
    let mut last_status = Instant::now();
    let (mut processed, mut busy_ms) = (0u32, 0f64);
    let mut over_budget_since: Option<Instant> = None;
    let mut rate_limit: Option<u32> = None;
    let mut error: Option<String> = None;

    while alive(&aim, generation) {
        let config = aim.config.lock().unwrap().clone();
        let rate = rate_limit.unwrap_or(config.rate_hz).clamp(10, 240);

        // Focus: every 500 ms.
        if last_focus_check.elapsed() >= Duration::from_millis(500) {
            last_focus_check = Instant::now();
            let now = focused_game(&config.games);
            let changed = match (&now, &focus) {
                (Some(a), Some(b)) => a.exe != b.exe || a.client != b.client || a.monitor != b.monitor,
                (None, None) => false,
                _ => true,
            };
            if changed {
                crop = None;
                if now.as_ref().map(|f| f.monitor) != dup.as_ref().map(|d| d.monitor) {
                    dup = None;
                }
                if let Some(f) = now.as_ref().filter(|f| det_exe.as_ref() != Some(&f.exe)) {
                    det = Detector::new();
                    det_exe = Some(f.exe.clone());
                    rate_limit = None;
                }
                if let Some(f) = &now {
                    *aim.screen.lock().unwrap() =
                        ((f.client.right - f.client.left) as u32, (f.client.bottom - f.client.top) as u32, Some(f.exe.clone()));
                }
            }
            if now.is_none() {
                FOCUSED.store(false, Ordering::SeqCst);
                dup = None; // don't hold the duplication while the game isn't focused
                aim.set_status(AimStatus { state: "idle".into(), ..Default::default() });
            } else if focus.is_none() {
                // Discard movement from before focus.
                DX.store(0, Ordering::SeqCst);
                DY.store(0, Ordering::SeqCst);
                FOCUSED.store(true, Ordering::SeqCst);
                det.last_frame = now_ms();
                det.last_target = now_ms();
            }
            focus = now;
        }
        let Some(f) = focus.as_ref() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };

        if dup.is_none() {
            match open(f.monitor) {
                Ok(d) => {
                    dup = Some(d);
                    error = None;
                }
                Err(e) => {
                    error = Some(format!("Screen capture unavailable: {}", e.message()));
                    aim.set_status(AimStatus {
                        state: "warning".into(),
                        game: Some(f.exe.clone()),
                        message: error.clone(),
                        ..Default::default()
                    });
                    std::thread::sleep(Duration::from_secs(1));
                    continue;
                }
            }
        }
        let d = dup.as_ref().unwrap();
        if crop.is_none() {
            crop = crop_rect(&f.client, config.crop, d).and_then(|r| make_crop(d, r, &f.client).ok());
            if crop.is_none() {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
        }
        let c = crop.as_mut().unwrap();

        // Next desktop frame.
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut res: Option<IDXGIResource> = None;
        match unsafe { d.dup.AcquireNextFrame(50, &mut info, &mut res) } {
            Ok(()) => {
                let due = last_copy.elapsed().as_secs_f64() * 1000.0 >= 1000.0 / rate as f64 - 1.0;
                if due && info.LastPresentTime != 0 {
                    if let Some(tex) = res.as_ref().and_then(|r| r.cast::<ID3D11Texture2D>().ok()) {
                        last_copy = Instant::now();
                        let (mut dx, mut dy) = (DX.swap(0, Ordering::SeqCst), DY.swap(0, Ordering::SeqCst));
                        if c.pending.len() == RING {
                            // Ring full: drop the oldest copy, keeping its mouse movement.
                            if let Some((_, _, odx, ody)) = c.pending.pop_front() {
                                dx += odx;
                                dy += ody;
                            }
                        }
                        let slot = c.next;
                        c.next = (c.next + 1) % RING;
                        unsafe { d.ctx.CopySubresourceRegion(&c.textures[slot], 0, 0, 0, 0, &tex, 0, Some(&c.src)) };
                        c.pending.push_back((slot, now_ms(), dx, dy));
                    }
                }
                drop(res);
                let _ = unsafe { d.dup.ReleaseFrame() };
            }
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {}
            Err(e) if e.code() == DXGI_ERROR_ACCESS_LOST => {
                // Mode change, UAC prompt, fullscreen switch: recreate.
                dup = None;
                crop = None;
                continue;
            }
            Err(e) => {
                error = Some(format!("Screen capture failed: {}", e.message()));
                dup = None;
                crop = None;
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }
        }

        // Read finished copies (older first). Wait only when no new frames are coming.
        let idle = c.pending.len() == 1 && last_copy.elapsed() > Duration::from_millis(100);
        let started = Instant::now();
        while process(&aim, d, c, &mut det, f, idle) {
            processed += 1;
        }
        busy_ms += started.elapsed().as_secs_f64() * 1000.0;

        // Budget guard: processing should stay under half the frame interval.
        let budget = 1000.0 / rate as f64;
        let avg = if processed > 0 { busy_ms / processed as f64 } else { 0.0 };
        if processed >= 10 && avg > budget * 0.5 {
            let since = *over_budget_since.get_or_insert_with(Instant::now);
            if since.elapsed() > Duration::from_secs(3) && rate > 20 {
                rate_limit = Some((rate * 2 / 3).max(20));
                over_budget_since = None;
            }
        } else {
            over_budget_since = None;
        }

        if last_status.elapsed() >= Duration::from_secs(1) {
            let secs = last_status.elapsed().as_secs_f32();
            let now = now_ms();
            let message = if error.is_some() {
                error.clone()
            } else if det.dark_frames > rate * 3 {
                Some(BLACK.into())
            } else if now - det.last_frame > 3000.0 {
                Some(NO_FRAMES.into())
            } else if det.manual == ManualColour::Replaced {
                Some(MANUAL_REPLACED.into())
            } else if det.manual == ManualColour::NotFound {
                Some(MANUAL_NOT_FOUND.into())
            } else if now - det.last_target > 4000.0 && f.game.color.is_none() && det.auto.is_none() {
                Some(NO_COLOUR.into())
            } else {
                rate_limit.map(|r| format!("Lowered to {r} frames/s to keep processing within budget."))
            };
            let warning =
                error.is_some() || det.dark_frames > rate * 3 || now - det.last_frame > 3000.0 || det.manual != ManualColour::Ok;
            aim.set_status(AimStatus {
                state: if warning { "warning" } else { "recording" }.into(),
                game: Some(f.exe.clone()),
                message,
                fps: processed as f32 / secs,
                process_ms: avg as f32,
                color: det.chooser.choice(f.game.color).0.or(det.auto),
            });
            last_status = Instant::now();
            processed = 0;
            busy_ms = 0.0;
        }
    }
    FOCUSED.store(false, Ordering::SeqCst);
    if !aim.running.load(Ordering::SeqCst) {
        aim.set_status(AimStatus { state: "off".into(), ..Default::default() });
    }
}
