//! The global hotkey: each press drives push-to-talk (card D-3, `voice`).

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

use crate::events::{self, HotkeyEvent, KeyState};

/// The default hotkey. A setting to change it comes later.
pub const DEFAULT: &str = "Ctrl+Alt+J";

/// The hotkey that is registered, if any (another app may already hold the default).
#[derive(Debug, Default)]
pub struct Registered(pub Mutex<Option<String>>);

impl Registered {
    pub fn get(&self) -> Option<String> {
        match self.0.lock() {
            Ok(guard) => guard.clone(),
            Err(poisoned) => poisoned.into_inner().clone(),
        }
    }

    fn set(&self, value: Option<String>) {
        match self.0.lock() {
            Ok(mut guard) => *guard = value,
            Err(poisoned) => *poisoned.into_inner() = value,
        }
    }
}

/// Parse a hotkey written like "Ctrl+Alt+J".
pub fn parse(text: &str) -> Result<Shortcut, String> {
    text.parse::<Shortcut>()
        .map_err(|err| format!("not a hotkey: {err}"))
}

/// Register [`DEFAULT`]. A failure (the keys are taken) leaves the app working without a hotkey.
pub fn register_default<R: Runtime>(app: &AppHandle<R>) {
    let registered = parse(DEFAULT)
        .and_then(|shortcut| {
            app.global_shortcut()
                .register(shortcut)
                .map_err(|err| err.to_string())
        })
        .map(|()| DEFAULT.to_owned());
    match registered {
        Ok(label) => app.state::<Registered>().set(Some(label)),
        Err(err) => eprintln!("hotkey not registered: {err}"),
    }
}

/// The global-shortcut plugin calls this for every registered hotkey.
pub fn on_shortcut<R: Runtime>(app: &AppHandle<R>, _shortcut: &Shortcut, event: ShortcutEvent) {
    let state = match event.state() {
        ShortcutState::Pressed => KeyState::Pressed,
        ShortcutState::Released => KeyState::Released,
    };
    if state == KeyState::Pressed {
        crate::voice::on_press(app);
    }
    let _ = app.emit(events::HOTKEY, HotkeyEvent { state });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_hotkey_parses() {
        assert!(parse(DEFAULT).is_ok());
    }

    #[test]
    fn nonsense_is_refused() {
        assert!(parse("Ctrl+Banana").is_err());
    }
}
