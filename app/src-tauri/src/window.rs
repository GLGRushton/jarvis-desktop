//! The one window.

use tauri::{AppHandle, Manager, Runtime};

/// The label of the window in `tauri.conf.json`.
pub const MAIN: &str = "main";

/// Show, restore and focus the window (tray "Open", a second launch, the hotkey).
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
