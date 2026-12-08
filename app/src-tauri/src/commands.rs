//! Commands the window can call. `send_text` is the seam for typed turns (D-4).

use tauri::{AppHandle, State};

use crate::events::{CurrentStatus, Status};
use crate::{hotkey, update};

/// The connection status now; the `status` event carries changes after this.
#[tauri::command]
pub fn get_status(status: State<'_, CurrentStatus>) -> Status {
    status.get()
}

/// A typed turn. D-4 sends it through Home Assistant's `assist_pipeline/run` with
/// `start_stage: "intent"` and answers with a `reply` event. Until then it says so.
#[tauri::command]
pub fn send_text(text: String) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("Type something first.".to_owned());
    }
    Err("Not connected to Home Assistant yet.".to_owned())
}

/// The app's version, for the window's footer.
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// The registered hotkey, or nothing if another app holds it.
#[tauri::command]
pub fn hotkey_label(registered: State<'_, hotkey::Registered>) -> Option<String> {
    registered.get()
}

/// Check for an update now; the answer comes as `update` events.
#[tauri::command]
pub fn check_for_update(app: AppHandle) {
    update::check_in_background(app, update::Trigger::Person);
}

/// Install the update the last check found.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    update::install(app).await
}
