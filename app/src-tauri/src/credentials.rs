//! The sign-in, kept in Windows Credential Manager and never in a file.

use jarvis_assist::Credential;

const SERVICE: &str = "Jarvis Desk";
const ACCOUNT: &str = "home-assistant";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

/// The stored credential, if any. An unreadable entry counts as none: the person signs in again.
pub fn load() -> Option<Credential> {
    let json = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&json).ok()
}

pub fn save(c: &Credential) -> Result<(), String> {
    let json = serde_json::to_string(c).map_err(|e| e.to_string())?;
    entry()?.set_password(&json).map_err(|e| e.to_string())
}

pub fn clear() {
    if let Ok(e) = entry() {
        let _ = e.delete_credential();
    }
}
