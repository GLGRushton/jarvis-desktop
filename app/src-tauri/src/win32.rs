//! The Windows calls Tauri does not wrap. This is the only module with `unsafe`, and only
//! because every Win32 function in the `windows` crate is an `unsafe fn`:
//!
//! - `ShowWindow(SW_SHOWNOACTIVATE)` / `ShowWindow(SW_HIDE)`: Tauri's `show()` activates the
//!   window, and the pill must appear without taking the keyboard from the person's app.
//! - `SHQueryUserNotificationState`: whether Windows says the person is busy (a full-screen game,
//!   a presentation), so toasts wait.
//!
//! Each call takes no pointers from us beyond a window handle Tauri gave us, and failures are
//! values, not panics.

#![allow(unsafe_code)]

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Shell::SHQueryUserNotificationState;
use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};

/// Show a window without activating it. The return value of `ShowWindow` is the previous
/// visibility, not an error, so there is nothing to report.
pub fn show_no_activate(hwnd: HWND) {
    // SAFETY: `hwnd` is a live window handle from Tauri; ShowWindow tolerates a stale one by
    // returning FALSE.
    let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
}

pub fn hide(hwnd: HWND) {
    // SAFETY: as above.
    let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
}

/// The raw `QUERY_USER_NOTIFICATION_STATE`, or `None` if Windows would not say.
pub fn notification_state() -> Option<i32> {
    // SAFETY: no arguments; the wrapper owns the out-pointer and returns a Result.
    unsafe { SHQueryUserNotificationState() }.ok().map(|s| s.0)
}
