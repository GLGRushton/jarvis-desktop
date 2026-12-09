//! Commands the window can call.

use tauri::{AppHandle, State};

use crate::events::{CurrentStatus, Status};
use crate::settings::Settings;
use crate::{core_data, hotkey, house, settings, update, voice, wake};

/// The connection status now; the `status` event carries changes after this.
#[tauri::command]
pub fn get_status(status: State<'_, CurrentStatus>) -> Status {
    status.get()
}

/// A typed turn (card D-4): the reply arrives as `turn` and `reply` events.
#[tauri::command]
pub async fn send_text(app: AppHandle, text: String) -> Result<(), String> {
    house::send_text(&app, text).await
}

/// The same as pressing the hotkey, for a button in the window.
#[tauri::command]
pub fn push_to_talk(app: AppHandle) {
    voice::on_press(&app);
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Settings {
    settings::load(&app)
}

/// Save the settings and reconnect with them.
#[tauri::command]
pub async fn save_settings(app: AppHandle, new: Settings) -> Result<(), String> {
    let mut new = new.normalised();
    // The wake word is switched by `set_wake_word`, which fetches its models.
    new.wake_word = settings::load(&app).wake_word;
    settings::save(&app, &new)?;
    house::restart(&app, None).await;
    wake::start_if_enabled(&app);
    Ok(())
}

/// Sign in in the browser.
#[tauri::command]
pub async fn sign_in(app: AppHandle) -> Result<(), String> {
    house::sign_in(&app).await
}

/// Sign in with a long-lived token (the fallback).
#[tauri::command]
pub async fn sign_in_with_token(app: AppHandle, token: String) -> Result<(), String> {
    house::sign_in_with_token(&app, token).await
}

#[tauri::command]
pub async fn sign_out(app: AppHandle) {
    house::sign_out(&app).await;
}

/// Turn the wake word on (downloading its models once) or off.
#[tauri::command]
pub async fn set_wake_word(app: AppHandle, on: bool) -> Result<(), String> {
    wake::enable(&app, on).await
}

/// Credit for the wake-word models, for the About page.
#[tauri::command]
pub fn wake_word_attribution() -> &'static str {
    jarvis_wake::models::MODEL_ATTRIBUTION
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

/// One of the core's read-only routes as JSON (card D-6): `{data, fetched_at_ms, stale,
/// stale_reason}`. Errors: `signed_out`, `not_allowed`, `core_unavailable`, `unreachable`,
/// `route_refused`, `not_found`, `core_error`. Changes arrive as `core_changed` events.
#[tauri::command]
pub async fn core_get(
    app: AppHandle,
    route: String,
) -> Result<jarvis_core_client::Fetched, String> {
    core_data::get(&app, &route).await
}

/// A tap on a plugin screen (card D-8): `tap` is `{ref, key, value?}`, the core's signed reference
/// unchanged, posted to `/ui/v1/act`. Answers the core's `{result, toast?, undo?}`. Errors are the
/// codes of `core_get`; a body that is not a tap is `route_refused`.
#[tauri::command]
pub async fn core_act(app: AppHandle, tap: serde_json::Value) -> Result<serde_json::Value, String> {
    core_data::act(&app, &tap).await
}

/// One of a plugin screen's pictures (`/ui/v1/image/...`) as a `data:` URL.
#[tauri::command]
pub async fn core_image(app: AppHandle, route: String) -> Result<String, String> {
    core_data::image(&app, &route).await
}

/// Open one of the core's own pages (such as `/approvals/<id>`) in a window of its own.
#[tauri::command]
pub async fn open_house_page(app: AppHandle, path: String) -> Result<(), String> {
    core_data::open_page(&app, &path).await
}
