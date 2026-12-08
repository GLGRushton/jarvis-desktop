//! The signed updater. It reads `desk-latest.json` from the latest GitHub release (see
//! `tauri.conf.json`), never `latest.json`, which belongs to the earlier desktop app.
//!
//! On start it checks quietly and tells the window only when there is an update. "Check for
//! updates" in the tray reports every outcome. Installing is the person's choice, from the window.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{events, window};

/// An update that was found and not yet installed.
#[derive(Default)]
pub struct PendingUpdate(pub Mutex<Option<Update>>);

impl PendingUpdate {
    fn put(&self, update: Option<Update>) {
        match self.0.lock() {
            Ok(mut guard) => *guard = update,
            Err(poisoned) => *poisoned.into_inner() = update,
        }
    }

    fn take(&self) -> Option<Update> {
        match self.0.lock() {
            Ok(mut guard) => guard.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        }
    }
}

/// Who asked for the check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// The quiet check at start.
    Startup,
    /// The person, from the tray or the window.
    Person,
}

/// Sent to the window as the [`events::UPDATE`] event.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UpdateEvent {
    Checking,
    UpToDate,
    Available { version: String },
    Installing { version: String },
    Failed { message: String },
}

/// What to tell the window about a check's outcome. A quiet check only speaks up when there is
/// something to install.
pub fn worth_telling(trigger: Trigger, event: &UpdateEvent) -> bool {
    match trigger {
        Trigger::Person => true,
        Trigger::Startup => matches!(event, UpdateEvent::Available { .. }),
    }
}

fn tell<R: Runtime>(app: &AppHandle<R>, trigger: Trigger, event: UpdateEvent) {
    if worth_telling(trigger, &event) {
        let _ = app.emit(events::UPDATE, event);
    }
}

/// Check for an update without blocking the caller.
pub fn check_in_background<R: Runtime>(app: AppHandle<R>, trigger: Trigger) {
    if trigger == Trigger::Person {
        window::show_main(&app);
    }
    tauri::async_runtime::spawn(async move {
        tell(&app, trigger, UpdateEvent::Checking);
        let event = match check(&app).await {
            Ok(Some(update)) => {
                let version = update.version.clone();
                app.state::<PendingUpdate>().put(Some(update));
                UpdateEvent::Available { version }
            }
            Ok(None) => UpdateEvent::UpToDate,
            Err(message) => UpdateEvent::Failed { message },
        };
        tell(&app, trigger, event);
    });
}

async fn check<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Update>, String> {
    let updater = app.updater().map_err(|err| err.to_string())?;
    updater.check().await.map_err(|err| err.to_string())
}

/// Download, verify and install the update that was found. On Windows the installer closes the
/// app and starts the new version itself.
pub async fn install<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let Some(update) = app.state::<PendingUpdate>().take() else {
        return Err("no update to install; check for updates first".to_owned());
    };
    let version = update.version.clone();
    let _ = app.emit(events::UPDATE, UpdateEvent::Installing { version });
    if let Err(err) = update.download_and_install(|_, _| {}, || {}).await {
        let message = err.to_string();
        let _ = app.emit(
            events::UPDATE,
            UpdateEvent::Failed {
                message: message.clone(),
            },
        );
        return Err(message);
    }
    // Reached only where the installer does not restart the app (not Windows).
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quiet_check_only_speaks_when_there_is_an_update() {
        let available = UpdateEvent::Available {
            version: "0.1.1".to_owned(),
        };
        assert!(worth_telling(Trigger::Startup, &available));
        assert!(!worth_telling(Trigger::Startup, &UpdateEvent::Checking));
        assert!(!worth_telling(Trigger::Startup, &UpdateEvent::UpToDate));
        assert!(!worth_telling(
            Trigger::Startup,
            &UpdateEvent::Failed {
                message: "offline".to_owned()
            }
        ));
    }

    #[test]
    fn a_check_the_person_asked_for_reports_everything() {
        assert!(worth_telling(Trigger::Person, &UpdateEvent::UpToDate));
        assert!(worth_telling(Trigger::Person, &UpdateEvent::Checking));
    }

    #[test]
    fn events_carry_a_kind_tag() -> Result<(), serde_json::Error> {
        let json = serde_json::to_string(&UpdateEvent::Available {
            version: "0.2.0".to_owned(),
        })?;
        assert_eq!(json, r#"{"kind":"available","version":"0.2.0"}"#);
        Ok(())
    }
}
