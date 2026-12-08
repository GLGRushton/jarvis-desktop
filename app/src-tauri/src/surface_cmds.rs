//! Mute, do not disturb and quit, for the tray flyout, the main window and the summon bar.
//!
//! - **Mute**: the app stops capturing and speaking until unmuted. Push-to-talk (the hotkey, the
//!   window's button, the summon bar's hold) does nothing, the wake word's microphone is closed,
//!   anything listening is ended and any reply playing is stopped. Typed turns still work and
//!   their replies are shown, not spoken.
//! - **Do not disturb**: toasts are held (as while Windows says the person is busy, decision D46)
//!   and the pill stays hidden. Held toasts are shown when it ends.
//! - **Quit**: ends the app.
//!
//! Both switches are kept in `quiet.json` in the app's config folder, so they survive a restart,
//! and every change is sent to every window as the [`QUIET`] event.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::{pill, toast, voice, wake};

/// Sent to every window when either switch changes. Payload: [`Quiet`].
pub const QUIET: &str = "quiet";

/// The two switches.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Quiet {
    pub muted: bool,
    pub do_not_disturb: bool,
}

/// What a change asks the rest of the app to do.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Effects {
    /// Close the wake word's microphone and end any listening or speaking.
    pub silence: bool,
    /// Start the wake word again if the person has it on.
    pub resume_wake: bool,
    /// Hide the pill now.
    pub hide_pill: bool,
    /// Show the toasts held while do not disturb was on.
    pub release_toasts: bool,
}

/// The effects of going from `before` to `after`. Pure, so it is tested below.
pub fn effects(before: Quiet, after: Quiet) -> Effects {
    Effects {
        silence: after.muted && !before.muted,
        resume_wake: before.muted && !after.muted,
        hide_pill: after.do_not_disturb && !before.do_not_disturb,
        release_toasts: before.do_not_disturb && !after.do_not_disturb,
    }
}

/// App state: the switches now.
#[derive(Debug, Default)]
pub struct QuietState(Mutex<Quiet>);

impl QuietState {
    pub fn get(&self) -> Quiet {
        match self.0.lock() {
            Ok(g) => *g,
            Err(p) => *p.into_inner(),
        }
    }

    /// Change the switches; returns what they were.
    fn replace(&self, next: Quiet) -> Quiet {
        match self.0.lock() {
            Ok(mut g) => std::mem::replace(&mut *g, next),
            Err(p) => std::mem::replace(&mut *p.into_inner(), next),
        }
    }
}

/// True while the person has muted the app.
pub fn muted<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<QuietState>().is_some_and(|s| s.get().muted)
}

/// True while do not disturb is on.
pub fn do_not_disturb<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<QuietState>()
        .is_some_and(|s| s.get().do_not_disturb)
}

fn file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("quiet.json"))
}

/// Read the saved switches; a missing or broken file means both off.
pub fn read(path: &Path) -> Quiet {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write(path: &Path, q: Quiet) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(&q).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

/// Load the saved switches at start, before the wake word starts.
pub fn load_saved<R: Runtime>(app: &AppHandle<R>) {
    let saved = file(app).map(|p| read(&p)).unwrap_or_default();
    app.state::<QuietState>().replace(saved);
}

/// Change the switches: save, apply and tell every window.
fn change<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut Quiet)) -> Result<Quiet, String> {
    let state = app.state::<QuietState>();
    let mut next = state.get();
    f(&mut next);
    let path = file(app).ok_or("no settings folder")?;
    write(&path, next)?;
    let before = state.replace(next);
    apply(app, effects(before, next));
    let _ = app.emit(QUIET, next);
    Ok(next)
}

fn apply<R: Runtime>(app: &AppHandle<R>, fx: Effects) {
    if fx.silence {
        wake::stop(app);
        voice::silence(app);
    }
    if fx.resume_wake {
        wake::start_if_enabled(app);
    }
    if fx.hide_pill {
        pill::hide_now(app);
    }
    if fx.release_toasts {
        toast::release_held(app);
    }
}

/// Both switches now (the windows read this once, then follow [`QUIET`]).
#[tauri::command]
pub fn get_quiet(state: tauri::State<'_, QuietState>) -> Quiet {
    state.get()
}

/// Mute (`true`) or unmute the app.
#[tauri::command]
pub fn set_muted(app: AppHandle, on: bool) -> Result<Quiet, String> {
    change(&app, |q| q.muted = on)
}

/// Turn do not disturb on or off.
#[tauri::command]
pub fn set_do_not_disturb(app: AppHandle, on: bool) -> Result<Quiet, String> {
    change(&app, |q| q.do_not_disturb = on)
}

/// Quit the app (the tray flyout's Quit).
#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    const OFF: Quiet = Quiet {
        muted: false,
        do_not_disturb: false,
    };

    #[test]
    fn muting_silences_and_unmuting_resumes_the_wake_word() {
        let on = Quiet { muted: true, ..OFF };
        let fx = effects(OFF, on);
        assert!(fx.silence && !fx.resume_wake);
        let fx = effects(on, OFF);
        assert!(fx.resume_wake && !fx.silence);
        // Muting twice does nothing the second time.
        assert_eq!(effects(on, on), Effects::default());
    }

    #[test]
    fn do_not_disturb_hides_the_pill_and_releases_toasts_when_it_ends() {
        let on = Quiet {
            do_not_disturb: true,
            ..OFF
        };
        let fx = effects(OFF, on);
        assert!(fx.hide_pill && !fx.release_toasts && !fx.silence);
        let fx = effects(on, OFF);
        assert!(fx.release_toasts && !fx.hide_pill);
    }

    #[test]
    fn the_switches_round_trip_and_a_missing_file_means_off() -> Result<(), String> {
        let dir = std::env::temp_dir().join(format!("jarvis-desk-quiet-{}", std::process::id()));
        let path = dir.join("quiet.json");
        assert_eq!(read(&path), OFF);
        let q = Quiet {
            muted: true,
            do_not_disturb: false,
        };
        write(&path, q)?;
        assert_eq!(read(&path), q);
        std::fs::write(&path, br#"{"do_not_disturb":true}"#).map_err(|e| e.to_string())?;
        assert_eq!(
            read(&path),
            Quiet {
                muted: false,
                do_not_disturb: true
            }
        );
        std::fs::write(&path, b"not json").map_err(|e| e.to_string())?;
        assert_eq!(read(&path), OFF);
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn the_event_payload_is_what_the_window_reads() -> Result<(), serde_json::Error> {
        let json = serde_json::to_string(&Quiet {
            muted: true,
            do_not_disturb: false,
        })?;
        assert_eq!(json, r#"{"muted":true,"do_not_disturb":false}"#);
        Ok(())
    }
}
