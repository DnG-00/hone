//! Raw mouse input (movement in raw counts and left-button changes) through a
//! message-only window with RIDEV_INPUTSINK, so it arrives while the game has
//! focus. Only the mouse is registered; the keyboard is never read. Recorded
//! only while a configured game is focused.

use super::{DX, DY, FOCUSED, INPUT_AIM, alive, now_ms};
use crate::aim::Aim;
use crate::aim::recorder::Click;
use std::sync::atomic::Ordering;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::{
    GetRawInputData, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RID_INPUT, RIDEV_INPUTSINK, RIDEV_REMOVE,
    RIM_TYPEMOUSE, RegisterRawInputDevices,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, HWND_MESSAGE, KillTimer, MSG,
    RegisterClassW, SetTimer, WINDOW_EX_STYLE, WINDOW_STYLE, WM_INPUT, WM_TIMER, WNDCLASSW,
};
use windows::core::w;

const LEFT_DOWN: u16 = 0x0001;
const LEFT_UP: u16 = 0x0002;
const MOVE_ABSOLUTE: u16 = 0x0001;

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg == WM_INPUT {
        handle_input(lparam);
    }
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

fn handle_input(lparam: LPARAM) {
    let mut raw = RAWINPUT::default();
    let mut size = size_of::<RAWINPUT>() as u32;
    let n = unsafe {
        GetRawInputData(
            HRAWINPUT(lparam.0 as _),
            RID_INPUT,
            Some(&mut raw as *mut _ as *mut _),
            &mut size,
            size_of::<RAWINPUTHEADER>() as u32,
        )
    };
    if n == u32::MAX || raw.header.dwType != RIM_TYPEMOUSE.0 || !FOCUSED.load(Ordering::Relaxed) {
        return;
    }
    let m = unsafe { raw.data.mouse };
    if (m.usFlags.0 & MOVE_ABSOLUTE) == 0 {
        DX.fetch_add(m.lLastX, Ordering::Relaxed);
        DY.fetch_add(m.lLastY, Ordering::Relaxed);
    }
    let buttons = unsafe { m.Anonymous.Anonymous.usButtonFlags };
    let down = buttons & LEFT_DOWN != 0;
    let up = buttons & LEFT_UP != 0;
    if down || up {
        super::LEFT_HELD.store(down, Ordering::Relaxed);
        if down {
            super::LAST_DOWN.store(now_ms().to_bits(), Ordering::Relaxed);
        }
        if let Some(aim) = INPUT_AIM.lock().unwrap().as_ref() {
            aim.recorder.lock().unwrap().push_click(Click { t: now_ms(), down });
        }
    }
}

pub fn run(aim: Aim, generation: u32) {
    unsafe {
        let Ok(module) = GetModuleHandleW(None) else { return };
        let class = w!("HoneAimInput");
        let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: module.into(), lpszClassName: class, ..Default::default() };
        RegisterClassW(&wc); // fails harmlessly when already registered by an earlier start
        let Ok(hwnd) = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            w!(""),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(module.into()),
            None,
        ) else {
            return;
        };
        let dev = RAWINPUTDEVICE { usUsagePage: 0x01, usUsage: 0x02, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd };
        if RegisterRawInputDevices(&[dev], size_of::<RAWINPUTDEVICE>() as u32).is_err() {
            let _ = DestroyWindow(hwnd);
            return;
        }
        SetTimer(Some(hwnd), 1, 250, None);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.message == WM_TIMER && !alive(&aim, generation) {
                break;
            }
            DispatchMessageW(&msg);
        }
        let _ = KillTimer(Some(hwnd), 1);
        // A newer start has registered its own window; removing would cancel it.
        let newer = super::GENERATION.load(Ordering::SeqCst) != generation;
        let remove = RAWINPUTDEVICE { usUsagePage: 0x01, usUsage: 0x02, dwFlags: RIDEV_REMOVE, hwndTarget: HWND::default() };
        if !newer {
            let _ = RegisterRawInputDevices(&[remove], size_of::<RAWINPUTDEVICE>() as u32);
        }
        let _ = DestroyWindow(hwnd);
    }
}
