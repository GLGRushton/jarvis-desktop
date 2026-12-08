//! Registering this PC with Home Assistant's `mobile_app` integration, the same API the official
//! companion apps use, as the signed-in person, and the webhook it gives (card D-11).
//!
//! - `POST /api/mobile_app/registrations` (any signed-in user, admin or not) makes a device owned
//!   by that user and answers with a `webhook_id`. `app_data.push_websocket_channel: true` gives
//!   the device a notify service, `notify.mobile_app_<device name>`, that delivers only over the
//!   WebSocket push channel this app holds open (`session`).
//! - The webhook (`POST /api/webhook/<webhook_id>`) reports back: each outcome as a
//!   `jarvis_desk_action_result` event, and one sensor listing what is switched on.
//!
//! The webhook id is a secret (anyone holding it can post as this device), so it is kept in
//! Windows Credential Manager, never in a file or a log.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

use super::command::{Capability, PROTOCOL};
use super::config::Config;

pub const APP_ID: &str = "com.jarvis.desk";
pub const APP_NAME: &str = "Jarvis Desk";
/// The event each outcome is reported as.
pub const RESULT_EVENT: &str = "jarvis_desk_action_result";
/// The sensor that says what is switched on.
pub const SENSOR_ID: &str = "jarvis_desk_actions";
/// Deadline for each HTTP call to Home Assistant.
pub const HTTP_DEADLINE: Duration = Duration::from_secs(10);

/// What registration gave, kept in Credential Manager.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Registration {
    pub webhook_id: String,
    /// The device name it was registered under; a new name registers again.
    pub device_name: String,
}

/// The registration request. `device_id` makes registering again update the same device.
pub fn registration_body(device_id: &str, device_name: &str, app_version: &str) -> Value {
    json!({
        "app_id": APP_ID,
        "app_name": APP_NAME,
        "app_version": app_version,
        "device_id": device_id,
        "device_name": device_name,
        "manufacturer": APP_NAME,
        "model": "Windows PC",
        "os_name": "Windows",
        // Home Assistant reads this key directly when it builds the device, so it must be sent.
        "os_version": "unknown",
        "supports_encryption": false,
        "app_data": { "push_websocket_channel": true },
    })
}

/// The `webhook_id` from a 201 answer.
pub fn parse_registration(body: &Value) -> Option<String> {
    body.get("webhook_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(str::to_owned)
}

/// One outcome, for the core: `{protocol, device_id, id, action, outcome, reason}`.
pub fn result_event(
    device_id: &str,
    id: Option<&str>,
    action: Option<&str>,
    outcome: &str,
    reason: Option<&str>,
) -> Value {
    json!({
        "type": "fire_event",
        "data": {
            "event_type": RESULT_EVENT,
            "event_data": {
                "protocol": PROTOCOL,
                "device_id": device_id,
                "id": id,
                "action": action,
                "outcome": outcome,
                "reason": reason,
            },
        },
    })
}

/// The sensor: its state is how many kinds of action are on; its attributes list them and the
/// allowed apps by id and name (never their paths).
pub fn sensor(cfg: &Config) -> Value {
    let on: Vec<&str> = cfg
        .switches
        .on()
        .into_iter()
        .map(Capability::name)
        .collect();
    let apps: Vec<Value> = if cfg.switches.apps {
        cfg.apps
            .iter()
            .map(|a| json!({"id": a.id, "name": a.name}))
            .collect()
    } else {
        Vec::new()
    };
    json!({
        "type": "register_sensor",
        "data": {
            "name": "Jarvis actions",
            "type": "sensor",
            "unique_id": SENSOR_ID,
            "state": on.len(),
            "icon": "mdi:monitor-lock",
            "entity_category": "diagnostic",
            "attributes": {
                "protocol": PROTOCOL,
                "actions": on,
                "apps": apps,
            },
        },
    })
}

/// The notify service Home Assistant makes for `device_name`, for the page to show. Home
/// Assistant's `slugify` also transliterates non-ASCII letters; this keeps ASCII letters and
/// digits only, so a name with accents may differ (the page says to check).
pub fn notify_service(device_name: &str) -> String {
    let mut slug = String::new();
    for c in device_name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('_') {
            slug.push('_');
        }
    }
    let slug = slug.trim_end_matches('_');
    format!("notify.mobile_app_{slug}")
}

/// The computer's name, for the device's default name.
pub fn computer_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .map(|n| n.trim().to_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| APP_NAME.to_owned())
}

/// Why a call to Home Assistant failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HttpError {
    /// 401/403: the sign-in is no good.
    NotAllowed,
    /// 410 from the webhook: the device was deleted in Home Assistant. Register again.
    Gone,
    Unreachable,
    Other(String),
}

/// Register (or register again) and return the new webhook id.
pub async fn register(
    http: &reqwest::Client,
    base: &Url,
    token: &str,
    body: &Value,
) -> Result<String, HttpError> {
    let url = base
        .join("/api/mobile_app/registrations")
        .map_err(|e| HttpError::Other(e.to_string()))?;
    let resp = http
        .post(url)
        .bearer_auth(token)
        .header("content-type", "application/json")
        .body(body.to_string())
        .timeout(HTTP_DEADLINE)
        .send()
        .await
        .map_err(|_| HttpError::Unreachable)?;
    match resp.status().as_u16() {
        200 | 201 => {}
        401 | 403 => return Err(HttpError::NotAllowed),
        s => return Err(HttpError::Other(format!("registration answered {s}"))),
    }
    let bytes = resp.bytes().await.map_err(|_| HttpError::Unreachable)?;
    let v: Value =
        serde_json::from_slice(&bytes).map_err(|_| HttpError::Other("not JSON".into()))?;
    parse_registration(&v).ok_or(HttpError::Other("no webhook id".into()))
}

/// Post one webhook message. The webhook needs no token: its id is the secret.
pub async fn webhook(
    http: &reqwest::Client,
    base: &Url,
    webhook_id: &str,
    payload: &Value,
) -> Result<(), HttpError> {
    let url = base
        .join(&format!("/api/webhook/{webhook_id}"))
        .map_err(|e| HttpError::Other(e.to_string()))?;
    let resp = http
        .post(url)
        .header("content-type", "application/json")
        .body(payload.to_string())
        .timeout(HTTP_DEADLINE)
        .send()
        .await
        .map_err(|_| HttpError::Unreachable)?;
    match resp.status().as_u16() {
        200..=299 => Ok(()),
        410 => Err(HttpError::Gone),
        s => Err(HttpError::Other(format!("webhook answered {s}"))),
    }
}

/// The registration in Windows Credential Manager.
pub mod secret {
    use super::Registration;

    const SERVICE: &str = "Jarvis Desk";
    const ACCOUNT: &str = "this-pc-webhook";

    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
    }

    pub fn load() -> Option<Registration> {
        let json = entry().ok()?.get_password().ok()?;
        serde_json::from_str(&json).ok()
    }

    pub fn save(r: &Registration) -> Result<(), String> {
        let json = serde_json::to_string(r).map_err(|e| e.to_string())?;
        entry()?.set_password(&json).map_err(|e| e.to_string())
    }

    pub fn clear() {
        if let Ok(e) = entry() {
            let _ = e.delete_credential();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_registration_asks_for_the_websocket_channel_only() {
        let b = registration_body("0123456789abcdef0123456789abcdef", "Study PC", "0.1.0");
        assert_eq!(b["app_data"], json!({"push_websocket_channel": true}));
        // No cloud push: without push_url Home Assistant cannot queue or forward elsewhere.
        assert!(b["app_data"].get("push_url").is_none());
        assert!(b["app_data"].get("push_token").is_none());
        for k in [
            "app_id",
            "app_name",
            "app_version",
            "device_name",
            "manufacturer",
            "model",
            "os_name",
            "os_version",
        ] {
            assert!(b[k].is_string(), "{k}");
        }
        assert_eq!(b["supports_encryption"], json!(false));
    }

    #[test]
    fn the_webhook_id_is_read_from_the_answer() {
        let ok = json!({"webhook_id": "abc123", "secret": null, "cloudhook_url": null, "remote_ui_url": null});
        assert_eq!(parse_registration(&ok), Some("abc123".into()));
        assert_eq!(parse_registration(&json!({"webhook_id": ""})), None);
        assert_eq!(parse_registration(&json!({"webhook_id": "../x"})), None);
        assert_eq!(parse_registration(&json!({})), None);
    }

    #[test]
    fn the_notify_service_follows_home_assistants_naming() {
        assert_eq!(notify_service("Study PC"), "notify.mobile_app_study_pc");
        assert_eq!(
            notify_service("DESKTOP-AB12"),
            "notify.mobile_app_desktop_ab12"
        );
        assert_eq!(
            notify_service("  Jarvis  Desk! "),
            "notify.mobile_app_jarvis_desk"
        );
    }

    #[test]
    fn the_sensor_lists_switches_and_app_ids_but_never_paths() -> Result<(), String> {
        let mut c = Config::default();
        c.add_app("Editor", "C:\\Tools\\editor.exe".into())?;
        let s = sensor(&c);
        assert_eq!(s["data"]["state"], json!(0));
        assert_eq!(s["data"]["attributes"]["apps"], json!([]));
        c.switches.apps = true;
        c.switches.lock = true;
        let s = sensor(&c);
        assert_eq!(s["data"]["state"], json!(2));
        assert_eq!(s["data"]["attributes"]["actions"], json!(["apps", "lock"]));
        assert_eq!(
            s["data"]["attributes"]["apps"],
            json!([{"id": "editor", "name": "Editor"}])
        );
        assert!(!s.to_string().contains("editor.exe"));
        Ok(())
    }

    #[test]
    fn results_carry_codes_only() {
        let e = result_event(
            "dev",
            Some("c-1"),
            Some("pc.lock"),
            "refused",
            Some("switched_off"),
        );
        assert_eq!(e["type"], "fire_event");
        assert_eq!(e["data"]["event_type"], RESULT_EVENT);
        assert_eq!(
            e["data"]["event_data"],
            json!({"protocol": 1, "device_id": "dev", "id": "c-1", "action": "pc.lock", "outcome": "refused", "reason": "switched_off"})
        );
    }
}
