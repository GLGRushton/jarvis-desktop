//! The person's settings, kept as JSON in the app's config folder. Nothing secret lives here:
//! the sign-in is in Windows Credential Manager (`credentials`).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Home Assistant's addresses, in the order to try them: the LAN address, then the tunnel.
    pub addresses: Vec<String>,
    /// The Jarvis pipeline's id; empty uses the person's preferred pipeline.
    pub pipeline: Option<String>,
    /// SHA-1 thumbprint (hex) of the client certificate in the Windows user store, for the tunnel.
    pub client_certificate: Option<String>,
    /// Speak replies as well as show them.
    pub speak_replies: bool,
    /// The microphone and speaker by name; `None` is the Windows default.
    pub microphone: Option<String>,
    pub speaker: Option<String>,
    /// The opt-in wake word (card D-5). Off until the person turns it on.
    pub wake_word: bool,
    /// 0 to 1; higher fires more easily. Capped at 0.7 because synthetic noise scored up to 0.26.
    pub wake_sensitivity: f32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            addresses: Vec::new(),
            pipeline: None,
            client_certificate: None,
            speak_replies: true,
            microphone: None,
            speaker: None,
            wake_word: false,
            wake_sensitivity: 0.5,
        }
    }
}

/// The highest sensitivity the setting allows (see `docs/decisions.md`).
pub const MAX_WAKE_SENSITIVITY: f32 = 0.7;

impl Settings {
    /// Clamp values a hand-edited file might hold.
    pub fn normalised(mut self) -> Self {
        self.wake_sensitivity = if self.wake_sensitivity.is_finite() {
            self.wake_sensitivity.clamp(0.0, MAX_WAKE_SENSITIVITY)
        } else {
            0.5
        };
        self.pipeline = self.pipeline.filter(|p| !p.trim().is_empty());
        self.client_certificate = self.client_certificate.filter(|c| !c.trim().is_empty());
        self
    }
}

fn file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("settings.json"))
}

pub fn load<R: Runtime>(app: &AppHandle<R>) -> Settings {
    file(app).map(|p| read(&p)).unwrap_or_default()
}

pub fn save<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    let path = file(app).ok_or("no settings folder")?;
    write(&path, s)
}

fn read(path: &Path) -> Settings {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Settings>(&b).ok())
        .unwrap_or_default()
        .normalised()
}

fn write(path: &Path, s: &Settings) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip_and_missing_fields_take_defaults() -> Result<(), String> {
        let dir = std::env::temp_dir().join(format!("jarvis-desk-settings-{}", std::process::id()));
        let path = dir.join("settings.json");
        let s = Settings {
            addresses: vec!["http://10.0.0.5:8123".into()],
            wake_word: true,
            ..Settings::default()
        };
        write(&path, &s)?;
        assert_eq!(read(&path), s);
        std::fs::write(&path, br#"{"addresses":["http://x"]}"#).map_err(|e| e.to_string())?;
        let partial = read(&path);
        assert!(partial.speak_replies);
        assert!(!partial.wake_word);
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn sensitivity_is_capped() {
        let s = Settings {
            wake_sensitivity: 0.95,
            ..Settings::default()
        }
        .normalised();
        assert!((s.wake_sensitivity - MAX_WAKE_SENSITIVITY).abs() < f32::EPSILON);
        let s = Settings {
            wake_sensitivity: f32::NAN,
            ..Settings::default()
        }
        .normalised();
        assert!((s.wake_sensitivity - 0.5).abs() < f32::EPSILON);
    }
}
