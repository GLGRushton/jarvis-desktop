//! The tray flyout (card D-9): a left click on the tray icon opens a small frameless panel
//! against the taskbar, centred on the icon; it hides when it loses focus. The right-click menu
//! is unchanged.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime};

use crate::surfaces::{self, Rect, Spec};

pub const SIZE: (f64, f64) = (360.0, 480.0);
/// Gap from the taskbar and the screen edges, in logical pixels (Windows 11 flyouts use 12).
pub const MARGIN: f64 = 12.0;
/// A tray click this soon after the flyout hid on blur is the click that blurred it: leave it
/// closed rather than reopen it, so a second click on the icon closes the flyout.
pub const REOPEN_GUARD: Duration = Duration::from_millis(300);

const SPEC: Spec = Spec {
    label: surfaces::FLYOUT,
    route: "/flyout",
    logical_size: SIZE,
    focusable: true,
};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    surfaces::build(app, &SPEC).map(|_| ())
}

/// Whether a tray click opens or closes the flyout.
#[derive(Debug, Default)]
pub struct Toggle {
    hidden_on_blur_at: Option<Instant>,
}

impl Toggle {
    /// True: show it. False: hide it (or leave it hidden).
    pub fn on_click(&mut self, visible: bool, now: Instant) -> bool {
        if visible {
            return false;
        }
        match self.hidden_on_blur_at.take() {
            Some(at) => now.saturating_duration_since(at) > REOPEN_GUARD,
            None => true,
        }
    }

    pub fn on_blur(&mut self, now: Instant) {
        self.hidden_on_blur_at = Some(now);
    }
}

#[derive(Debug, Default)]
pub struct ToggleState(Mutex<Toggle>);

fn with_toggle<T>(app: &AppHandle<impl Runtime>, f: impl FnOnce(&mut Toggle) -> T) -> T {
    let state = app.state::<ToggleState>();
    let mut guard = match state.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    };
    f(&mut guard)
}

/// A left click on the tray icon, with the icon's rectangle from the tray event.
pub fn on_tray_click<R: Runtime>(app: &AppHandle<R>, icon: tauri::Rect) {
    let Some(window) = app.get_webview_window(surfaces::FLYOUT) else {
        // No flyout (it failed to build): fall back to the old behaviour.
        crate::window::show_main(app);
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    if !with_toggle(app, |t| t.on_click(visible, Instant::now())) {
        let _ = window.hide();
        return;
    }
    let icon = icon_rect(icon);
    if let Some(screen) = surfaces::screen_at(
        app,
        f64::from(icon.x) + f64::from(icon.w) / 2.0,
        f64::from(icon.y) + f64::from(icon.h) / 2.0,
    ) {
        let size = surfaces::physical(SIZE, screen.scale);
        let margin = surfaces::physical((MARGIN, 0.0), screen.scale).0;
        let origin = surfaces::beside_tray(icon, screen.bounds, screen.work, size, margin);
        surfaces::place(&window, origin, size);
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Called from the window-event hook.
pub fn on_blur<R: Runtime>(window: &tauri::Window<R>) {
    with_toggle(window.app_handle(), |t| t.on_blur(Instant::now()));
    let _ = window.hide();
}

/// Hide the flyout (the page's own close, or after it opened something).
#[tauri::command]
pub fn flyout_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(surfaces::FLYOUT) {
        let _ = w.hide();
    }
}

/// The tray reports the icon in physical pixels on Windows; convert in case it is logical.
fn icon_rect(rect: tauri::Rect) -> Rect {
    let pos = rect.position.to_physical::<i32>(1.0);
    let size = rect.size.to_physical::<u32>(1.0);
    Rect {
        x: pos.x,
        y: pos.y,
        w: size.width,
        h: size.height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_click_opens_and_a_click_on_an_open_flyout_closes_it() {
        let mut t = Toggle::default();
        let now = Instant::now();
        assert!(t.on_click(false, now));
        assert!(!t.on_click(true, now));
    }

    #[test]
    fn the_click_that_blurred_it_does_not_reopen_it() {
        let mut t = Toggle::default();
        let now = Instant::now();
        t.on_blur(now);
        assert!(!t.on_click(false, now + Duration::from_millis(120)));
        // The next click opens it again.
        assert!(t.on_click(false, now + Duration::from_millis(200)));
    }

    #[test]
    fn a_click_long_after_a_blur_opens_it() {
        let mut t = Toggle::default();
        let now = Instant::now();
        t.on_blur(now);
        assert!(t.on_click(false, now + Duration::from_secs(5)));
    }
}
