//! The summon bar (card D-9): a launcher over any app, opened by the summon hotkey
//! (Ctrl+Alt+J by default). It is centred a fifth of the way down the monitor the pointer is
//! on, takes focus so its input is ready, and hides when it loses focus or the page asks
//! (Escape).
//!
//! Hold to talk lives in it: the page calls `talk_hold(true)` when its mic button or Space (in
//! an empty input) goes down and `talk_hold(false)` when it comes up. Key events inside our own
//! window are reliable, unlike the global hotkey's release (decision D9), so the bar can offer
//! true hold-to-talk while the global talk hotkey keeps toggling.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};

use crate::surfaces::{self, CurrentPhase, Spec};
use crate::voice::{self, Phase};

/// Logical size: room for the bar and a short list of results below it. The page draws the
/// bar's shape on a transparent window.
pub const SIZE: (f64, f64) = (680.0, 420.0);
/// The bar's top sits this fraction of the way down the work area.
pub const FRACTION_DOWN: f64 = 0.2;

const SPEC: Spec = Spec {
    label: surfaces::SUMMON,
    route: "/summon",
    logical_size: SIZE,
    focusable: true,
};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    surfaces::build(app, &SPEC).map(|_| ())
}

/// The summon hotkey: show the bar, or hide it if it is already up and focused.
pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(surfaces::SUMMON) else {
        return;
    };
    let showing = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if showing && focused {
        let _ = window.hide();
    } else {
        show(app, &window);
    }
}

fn show<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let screen = app
        .cursor_position()
        .ok()
        .and_then(|p| surfaces::screen_at(app, p.x, p.y))
        .or_else(|| surfaces::primary_screen(app));
    if let Some(screen) = screen {
        let size = surfaces::physical(SIZE, screen.scale);
        let origin = surfaces::upper_centre(screen.work, size, FRACTION_DOWN);
        surfaces::place(window, origin, size);
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(surfaces::SUMMON, surfaces::SUMMON_SHOWN, ());
}

/// Called from the window-event hook: the bar hides as soon as it loses focus.
pub fn on_blur<R: Runtime>(window: &tauri::Window<R>) {
    let _ = window.hide();
}

/// What the summon bar's hold-to-talk should do with voice's toggle (`voice::on_press`).
///
/// The toggle starts listening from idle, ends the speech while listening, and stops Jarvis
/// while he speaks. A press from idle opens the microphone asynchronously, so a release can
/// arrive before the phase says "listening": then the end is remembered and done when it does.
#[derive(Debug, Default)]
pub struct Hold {
    held: bool,
    started: bool,
    end_when_listening: bool,
}

impl Hold {
    /// The button went down. True means press the toggle.
    pub fn down(&mut self, phase: Phase) -> bool {
        if self.held {
            return false;
        }
        self.held = true;
        self.end_when_listening = false;
        self.started = phase == Phase::Idle;
        // From idle: start listening. While he speaks: stop him (a hold interrupts).
        matches!(phase, Phase::Idle | Phase::Speaking)
    }

    /// The button came up. True means press the toggle now.
    pub fn up(&mut self, phase: Phase) -> bool {
        if !self.held {
            return false;
        }
        self.held = false;
        let started = std::mem::take(&mut self.started);
        match phase {
            Phase::Listening => started,
            // The microphone is still opening.
            Phase::Idle if started => {
                self.end_when_listening = true;
                false
            }
            _ => false,
        }
    }

    /// A phase change. True means press the toggle now (a release that came early).
    pub fn phase(&mut self, phase: Phase) -> bool {
        match phase {
            Phase::Listening if self.end_when_listening => {
                self.end_when_listening = false;
                true
            }
            Phase::Listening => false,
            // The start failed, or the turn moved on by itself.
            _ => {
                self.end_when_listening = false;
                false
            }
        }
    }
}

/// The summon bar's hold-to-talk state.
#[derive(Debug, Default)]
pub struct HoldState(Mutex<Hold>);

fn with_hold<T>(app: &AppHandle<impl Runtime>, f: impl FnOnce(&mut Hold) -> T) -> T {
    let state = app.state::<HoldState>();
    let mut guard = match state.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    };
    f(&mut guard)
}

/// Press voice's toggle outside the event callback that may have called us.
fn press<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { voice::on_press(&app) });
}

/// Fed by the voice watcher in `surfaces`.
pub fn on_phase<R: Runtime>(app: &AppHandle<R>, phase: Phase) {
    if with_hold(app, |h| h.phase(phase)) {
        press(app);
    }
}

/// Hold to talk from the summon bar (or any surface): `pressed` true on down, false on up.
#[tauri::command]
pub fn talk_hold(app: AppHandle, pressed: bool) {
    let phase = app.state::<CurrentPhase>().get();
    let go = with_hold(&app, |h| if pressed { h.down(phase) } else { h.up(phase) });
    if go {
        press(&app);
    }
}

/// Hide the summon bar (Escape, or after it ran something).
#[tauri::command]
pub fn summon_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(surfaces::SUMMON) {
        let _ = w.hide();
    }
}

/// Show the main window at a page (`/approvals/7`), from the summon bar, the flyout or a
/// toast. The main window receives a `navigate` event with the path.
#[tauri::command]
pub fn open_main_at(app: AppHandle, path: String) {
    surfaces::open_main_at(&app, &path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hold_from_idle_starts_and_ends_listening() {
        let mut h = Hold::default();
        assert!(h.down(Phase::Idle), "press to start");
        assert!(!h.phase(Phase::Listening));
        assert!(h.up(Phase::Listening), "press to end the speech");
    }

    #[test]
    fn a_release_before_the_mic_opens_ends_it_once_listening() {
        let mut h = Hold::default();
        assert!(h.down(Phase::Idle));
        assert!(!h.up(Phase::Idle), "nothing to end yet");
        assert!(h.phase(Phase::Listening), "ended as soon as it listens");
        assert!(!h.phase(Phase::Listening), "only once");
    }

    #[test]
    fn a_failed_start_forgets_the_early_release() {
        let mut h = Hold::default();
        assert!(h.down(Phase::Idle));
        assert!(!h.up(Phase::Idle));
        assert!(!h.phase(Phase::Idle));
        // A later wake-word turn is not cut short.
        assert!(!h.phase(Phase::Listening));
    }

    #[test]
    fn a_hold_while_he_speaks_stops_him_and_the_release_does_nothing() {
        let mut h = Hold::default();
        assert!(h.down(Phase::Speaking));
        assert!(!h.up(Phase::Idle));
        assert!(!h.phase(Phase::Listening));
    }

    #[test]
    fn a_hold_during_another_turn_leaves_it_alone() {
        let mut h = Hold::default();
        assert!(!h.down(Phase::Thinking));
        assert!(!h.up(Phase::Thinking));
        // Listening started by the talk hotkey is not ended by a stray release.
        assert!(!h.down(Phase::Listening));
        assert!(!h.up(Phase::Listening));
    }

    #[test]
    fn repeated_downs_and_stray_ups_are_ignored() {
        let mut h = Hold::default();
        assert!(!h.up(Phase::Listening));
        assert!(h.down(Phase::Idle));
        assert!(!h.down(Phase::Idle), "key repeat");
        assert!(h.up(Phase::Listening));
        assert!(!h.up(Phase::Listening));
    }
}
