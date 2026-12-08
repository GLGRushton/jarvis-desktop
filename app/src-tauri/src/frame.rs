//! The main window's frame (card D-9): it is frameless and the page draws its own title bar
//! (the design's "HTML title bar"), so the page drives minimise, maximise and close through
//! these commands, and drags with `data-tauri-drag-region`. On Windows 11 the window gets the
//! Mica backdrop; elsewhere nothing changes and the page paints its own background.
//!
//! The window is transparent so Mica can show through. The page asks `window_material` once:
//! `"mica"` means leave the root background transparent (or lightly tinted); `"none"` means
//! paint it opaque, or the desktop shows through.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};

use crate::window;

/// Whether Mica was applied to the main window.
#[derive(Debug, Default)]
pub struct Material(AtomicBool);

/// Apply Mica to the main window (Windows 11 only; a no-op returning false elsewhere).
pub fn apply<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window(window::MAIN) else {
        return;
    };
    let applied = apply_mica(&main);
    app.state::<Material>().0.store(applied, Ordering::Relaxed);
}

#[cfg(windows)]
fn apply_mica<R: Runtime>(main: &WebviewWindow<R>) -> bool {
    // Dark, to match the app's dark palette whatever the Windows theme is.
    match window_vibrancy::apply_mica(main, Some(true)) {
        Ok(()) => true,
        Err(err) => {
            // Windows 10: no Mica. Expected, and the page paints an opaque background.
            eprintln!("no Mica: {err}");
            false
        }
    }
}

#[cfg(not(windows))]
fn apply_mica<R: Runtime>(_main: &WebviewWindow<R>) -> bool {
    false
}

/// `"mica"` or `"none"`: what is behind the page.
#[tauri::command]
pub fn window_material(material: State<'_, Material>) -> &'static str {
    if material.0.load(Ordering::Relaxed) {
        "mica"
    } else {
        "none"
    }
}

#[tauri::command]
pub fn window_minimise(window: WebviewWindow) {
    let _ = window.minimize();
}

/// Maximise, or restore if maximised. Returns whether the window is now maximised, so the
/// title bar can swap its icon.
#[tauri::command]
pub fn window_toggle_maximise(window: WebviewWindow) -> bool {
    let maximised = window.is_maximized().unwrap_or(false);
    let _ = if maximised {
        window.unmaximize()
    } else {
        window.maximize()
    };
    !maximised
}

/// Close hides to the tray, like the close box did; Quit is in the tray menu.
#[tauri::command]
pub fn window_close(window: WebviewWindow) {
    let _ = window.hide();
}
