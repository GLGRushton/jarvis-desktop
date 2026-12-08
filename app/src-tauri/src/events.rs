//! Events the shell sends to the window, and the connection status it shows.
//!
//! These names are the seams the later cards fill in: D-2 sets the [`Status`], D-3 reacts to the
//! hotkey, D-4 sends [`REPLY`] after a typed turn.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// The connection status changed. Payload: [`Status`].
pub const STATUS: &str = "status";
/// The global hotkey was pressed or released. Payload: [`HotkeyEvent`].
pub const HOTKEY: &str = "hotkey";
/// Reply text for the window. Payload: [`Reply`]. Sent by D-4 (typed) and D-3 (spoken).
#[allow(dead_code)] // The sender arrives with D-3 and D-4.
pub const REPLY: &str = "reply";
/// What the updater found or did. Payload: [`crate::update::UpdateEvent`].
pub const UPDATE: &str = "update";

/// The connection to Home Assistant, as the person should see it (design lesson 5: a wrong
/// credential says so, it is never a generic "offline").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)] // D-2 sets the other states.
pub enum Status {
    /// No server address has been entered yet.
    NotSetUp,
    /// The server is known but nobody is signed in, or the login was refused.
    SignedOut,
    /// The server could not be reached.
    Unreachable,
    /// The server refused the client certificate.
    CertificateRefused,
    /// Signed in and ready.
    Connected,
}

/// The status the window reads on start; events keep it current after that.
#[derive(Debug)]
pub struct CurrentStatus(pub Mutex<Status>);

impl Default for CurrentStatus {
    fn default() -> Self {
        Self(Mutex::new(Status::NotSetUp))
    }
}

impl CurrentStatus {
    pub fn get(&self) -> Status {
        match self.0.lock() {
            Ok(guard) => *guard,
            Err(poisoned) => *poisoned.into_inner(),
        }
    }
}

/// Record a new status and tell the window.
#[allow(dead_code)] // D-2 calls this.
pub fn set_status<R: Runtime>(app: &AppHandle<R>, status: Status) {
    let state = app.state::<CurrentStatus>();
    match state.0.lock() {
        Ok(mut guard) => *guard = status,
        Err(poisoned) => *poisoned.into_inner() = status,
    }
    let _ = app.emit(STATUS, status);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyState {
    Pressed,
    Released,
}

#[derive(Debug, Clone, Serialize)]
pub struct HotkeyEvent {
    pub state: KeyState,
}

#[derive(Debug, Clone, Serialize)]
#[allow(dead_code)] // D-3 and D-4 send it.
pub struct Reply {
    pub text: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_names_are_what_the_window_expects() -> Result<(), serde_json::Error> {
        let names: Vec<String> = [
            Status::NotSetUp,
            Status::SignedOut,
            Status::Unreachable,
            Status::CertificateRefused,
            Status::Connected,
        ]
        .iter()
        .map(serde_json::to_string)
        .collect::<Result<_, _>>()?;
        assert_eq!(
            names,
            [
                "\"not_set_up\"",
                "\"signed_out\"",
                "\"unreachable\"",
                "\"certificate_refused\"",
                "\"connected\""
            ]
        );
        Ok(())
    }

    #[test]
    fn the_status_starts_as_not_set_up() {
        assert_eq!(CurrentStatus::default().get(), Status::NotSetUp);
    }
}
