//! The pill (card D-9): a 380 x 96 caption at the bottom centre of the primary monitor that shows
//! while Jarvis is listening, thinking or speaking, and hides 1.3 s after he goes idle.
//!
//! It never takes focus: the window is made non-focusable, and on Windows it is shown with
//! `SW_SHOWNOACTIVATE` (`win32`), because a plain show activates the window and would pull
//! the keyboard away from whatever the person is typing in.

use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tokio::sync::mpsc;
use tokio::time::{sleep_until, Instant};

use crate::surfaces::{self, Spec};
use crate::voice::Phase;

/// How long the pill stays after Jarvis goes idle (the design's 1.3 s).
pub const HIDE_AFTER: Duration = Duration::from_millis(1300);
/// Logical size from the design.
pub const SIZE: (f64, f64) = (380.0, 96.0);
/// Gap between the pill and the taskbar, in logical pixels.
pub const MARGIN: f64 = 24.0;

const SPEC: Spec = Spec {
    label: surfaces::PILL,
    route: "/pill",
    logical_size: SIZE,
    focusable: false,
};

/// Turn phase changes into show and hide calls: show as soon as a phase other than idle
/// arrives, hide [`HIDE_AFTER`] after idle unless another phase arrives first. Ends when the
/// sender is dropped. Time is tokio's, so tests run it with paused time.
pub async fn drive<F: FnMut(bool)>(mut phases: mpsc::UnboundedReceiver<Phase>, mut set_visible: F) {
    let mut visible = false;
    let mut hide_at: Option<Instant> = None;
    loop {
        let deadline = async {
            match hide_at {
                Some(at) => sleep_until(at).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            phase = phases.recv() => match phase {
                None => break,
                Some(Phase::Idle) => {
                    if visible && hide_at.is_none() {
                        hide_at = Some(Instant::now() + HIDE_AFTER);
                    }
                }
                Some(_) => {
                    hide_at = None;
                    if !visible {
                        visible = true;
                        set_visible(true);
                    }
                }
            },
            () = deadline => {
                hide_at = None;
                visible = false;
                set_visible(false);
            }
        }
    }
}

/// Make the pill window and start its driver. Returns the sender the voice watcher feeds.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> Option<mpsc::UnboundedSender<Phase>> {
    if let Err(err) = surfaces::build(app, &SPEC) {
        eprintln!("pill not made: {err}");
        return None;
    }
    let (tx, rx) = mpsc::unbounded_channel();
    let handle = app.clone();
    tauri::async_runtime::spawn(drive(rx, move |show| {
        if let Some(window) = handle.get_webview_window(surfaces::PILL) {
            if show {
                // Do not disturb keeps the pill hidden (`surface_cmds`).
                if !crate::surface_cmds::do_not_disturb(&handle) {
                    show_pill(&handle, &window);
                }
            } else {
                hide_pill(&window);
            }
        }
    }));
    Some(tx)
}

/// Hide the pill at once (do not disturb was just turned on).
pub fn hide_now<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(surfaces::PILL) {
        hide_pill(&window);
    }
}

fn show_pill<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    // Placed on every show: the taskbar, the monitors or their scaling may have changed.
    if let Some(screen) = surfaces::primary_screen(app) {
        let size = surfaces::physical(SIZE, screen.scale);
        let margin = surfaces::physical((MARGIN, 0.0), screen.scale).0;
        surfaces::place(
            window,
            surfaces::bottom_centre(screen.work, size, margin),
            size,
        );
    }
    show_without_focus(window);
}

#[cfg(windows)]
fn show_without_focus<R: Runtime>(window: &WebviewWindow<R>) {
    match window.hwnd() {
        Ok(hwnd) => crate::win32::show_no_activate(hwnd),
        Err(_) => {
            let _ = window.show();
        }
    }
}

#[cfg(not(windows))]
fn show_without_focus<R: Runtime>(window: &WebviewWindow<R>) {
    // Non-focusable windows do not take focus on show outside Windows.
    let _ = window.show();
}

#[cfg(windows)]
fn hide_pill<R: Runtime>(window: &WebviewWindow<R>) {
    // Shown through Win32, so hidden through it too: Tauri's own `hide` compares with the
    // visibility it set itself and would do nothing.
    match window.hwnd() {
        Ok(hwnd) => crate::win32::hide(hwnd),
        Err(_) => {
            let _ = window.hide();
        }
    }
}

#[cfg(not(windows))]
fn hide_pill<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.hide();
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    type Log = Arc<Mutex<Vec<bool>>>;

    fn started() -> (mpsc::UnboundedSender<Phase>, Log) {
        let (tx, rx) = mpsc::unbounded_channel();
        let log: Log = Arc::default();
        let sink = log.clone();
        tokio::spawn(drive(rx, move |v| {
            if let Ok(mut l) = sink.lock() {
                l.push(v);
            }
        }));
        (tx, log)
    }

    fn calls(log: &Log) -> Vec<bool> {
        log.lock().map(|l| l.clone()).unwrap_or_default()
    }

    async fn after(ms: u64) {
        tokio::time::sleep(Duration::from_millis(ms)).await;
    }

    #[tokio::test(start_paused = true)]
    async fn shows_on_listening_and_hides_1_3_s_after_idle() {
        let (tx, log) = started();
        let _ = tx.send(Phase::Listening);
        after(1).await;
        assert_eq!(calls(&log), [true]);
        let _ = tx.send(Phase::Thinking);
        let _ = tx.send(Phase::Speaking);
        after(5000).await;
        assert_eq!(calls(&log), [true], "stays while active, shown once");
        let _ = tx.send(Phase::Idle);
        after(1299).await;
        assert_eq!(calls(&log), [true]);
        after(2).await;
        assert_eq!(calls(&log), [true, false]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_new_turn_within_the_grace_keeps_it_up() {
        let (tx, log) = started();
        let _ = tx.send(Phase::Listening);
        let _ = tx.send(Phase::Idle);
        after(1000).await;
        let _ = tx.send(Phase::Listening);
        after(2000).await;
        assert_eq!(calls(&log), [true]);
        let _ = tx.send(Phase::Idle);
        after(1301).await;
        assert_eq!(calls(&log), [true, false]);
    }

    #[tokio::test(start_paused = true)]
    async fn repeated_idles_do_not_push_the_hide_back() {
        let (tx, log) = started();
        let _ = tx.send(Phase::Speaking);
        let _ = tx.send(Phase::Idle);
        after(1000).await;
        let _ = tx.send(Phase::Idle);
        after(301).await;
        assert_eq!(calls(&log), [true, false]);
    }

    #[tokio::test(start_paused = true)]
    async fn idle_while_hidden_does_nothing() {
        let (tx, log) = started();
        let _ = tx.send(Phase::Idle);
        after(5000).await;
        assert!(calls(&log).is_empty());
    }
}
