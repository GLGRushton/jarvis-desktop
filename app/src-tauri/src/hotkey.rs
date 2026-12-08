//! The global hotkeys (decision D40): the summon hotkey (Ctrl+Alt+J) opens the summon bar, where
//! hold-to-talk lives; the talk hotkey (Ctrl+Alt+Space) drives push-to-talk directly, toggling
//! as in decision D9. Both can be changed or switched off; they are kept in `hotkeys.json` in the
//! app's config folder, apart from the connection settings.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

use crate::events::{self, HotkeyEvent, KeyState};

/// The summon bar's default (the design's; Alt+Space is taken by ChatGPT, Copilot and Gemini).
pub const DEFAULT_SUMMON: &str = "Ctrl+Alt+J";
/// Push-to-talk's default.
pub const DEFAULT_TALK: &str = "Ctrl+Alt+Space";

/// What a hotkey does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Summon,
    Talk,
}

/// The person's choice: a hotkey as text ("Ctrl+Alt+J"), or `None` for off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Hotkeys {
    pub summon: Option<String>,
    pub talk: Option<String>,
}

impl Default for Hotkeys {
    fn default() -> Self {
        Self {
            summon: Some(DEFAULT_SUMMON.into()),
            talk: Some(DEFAULT_TALK.into()),
        }
    }
}

/// Parse a hotkey written like "Ctrl+Alt+J". It must have a modifier, or it would swallow a
/// key the person types.
pub fn parse(text: &str) -> Result<Shortcut, String> {
    let shortcut = text
        .trim()
        .parse::<Shortcut>()
        .map_err(|err| format!("not a hotkey: {err}"))?;
    if shortcut.mods.is_empty() {
        return Err("a hotkey needs Ctrl, Alt, Shift or the Windows key".into());
    }
    Ok(shortcut)
}

/// A hotkey ready to register.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Binding {
    pub action: Action,
    pub label: String,
    pub shortcut: Shortcut,
}

/// Check a choice: each hotkey parses, and the two differ. Empty text means off.
pub fn assign(choice: &Hotkeys) -> Result<Vec<Binding>, String> {
    let mut out: Vec<Binding> = Vec::new();
    for (action, text) in [
        (Action::Summon, &choice.summon),
        (Action::Talk, &choice.talk),
    ] {
        let Some(text) = text.as_deref().map(str::trim).filter(|t| !t.is_empty()) else {
            continue;
        };
        let shortcut = parse(text).map_err(|e| format!("{}: {e}", name(action)))?;
        if out.iter().any(|b| b.shortcut.id() == shortcut.id()) {
            return Err("the summon and talk hotkeys must differ".into());
        }
        out.push(Binding {
            action,
            label: text.to_owned(),
            shortcut,
        });
    }
    Ok(out)
}

fn name(action: Action) -> &'static str {
    match action {
        Action::Summon => "summon hotkey",
        Action::Talk => "talk hotkey",
    }
}

/// One hotkey as the window shows it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Slot {
    /// The chosen keys, or nothing when switched off.
    pub keys: Option<String>,
    /// False when another app holds the keys.
    pub registered: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct HotkeyStatus {
    pub summon: Slot,
    pub talk: Slot,
}

/// The hotkeys that are registered now.
#[derive(Debug, Default)]
pub struct Registered(Mutex<Vec<Binding>>);

impl Registered {
    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<Binding>> {
        match self.0.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        }
    }

    /// The summon hotkey's label, if registered (the `hotkey_label` command).
    pub fn get(&self) -> Option<String> {
        self.lock()
            .iter()
            .find(|b| b.action == Action::Summon)
            .map(|b| b.label.clone())
    }

    fn action_for(&self, shortcut: &Shortcut) -> Option<Action> {
        self.lock()
            .iter()
            .find(|b| b.shortcut.id() == shortcut.id())
            .map(|b| b.action)
    }
}

fn file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("hotkeys.json"))
}

fn load<R: Runtime>(app: &AppHandle<R>) -> Hotkeys {
    file(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save<R: Runtime>(app: &AppHandle<R>, choice: &Hotkeys) -> Result<(), String> {
    let path = file(app).ok_or("no settings folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(choice).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

/// Replace the registered hotkeys with `bindings`. A hotkey another app holds is reported, not
/// fatal: the app works without it.
fn register<R: Runtime>(
    app: &AppHandle<R>,
    choice: &Hotkeys,
    bindings: Vec<Binding>,
) -> HotkeyStatus {
    let gs = app.global_shortcut();
    let registered = app.state::<Registered>();
    let mut current = registered.lock();
    for old in current.drain(..) {
        let _ = gs.unregister(old.shortcut);
    }
    let mut status = HotkeyStatus {
        summon: Slot {
            keys: choice.summon.clone().filter(|s| !s.trim().is_empty()),
            registered: false,
        },
        talk: Slot {
            keys: choice.talk.clone().filter(|s| !s.trim().is_empty()),
            registered: false,
        },
    };
    for b in bindings {
        match gs.register(b.shortcut) {
            Ok(()) => {
                match b.action {
                    Action::Summon => status.summon.registered = true,
                    Action::Talk => status.talk.registered = true,
                }
                current.push(b);
            }
            Err(err) => eprintln!("{} not registered: {err}", name(b.action)),
        }
    }
    status
}

fn status<R: Runtime>(app: &AppHandle<R>) -> HotkeyStatus {
    let choice = load(app);
    let current = app.state::<Registered>();
    let current = current.lock();
    let has = |a| current.iter().any(|b| b.action == a);
    HotkeyStatus {
        summon: Slot {
            keys: choice.summon.clone(),
            registered: has(Action::Summon),
        },
        talk: Slot {
            keys: choice.talk.clone(),
            registered: has(Action::Talk),
        },
    }
}

/// Register the saved hotkeys at start. A broken file falls back to the defaults.
pub fn register_saved<R: Runtime>(app: &AppHandle<R>) {
    let choice = load(app);
    let (choice, bindings) = match assign(&choice) {
        Ok(b) => (choice, b),
        Err(err) => {
            eprintln!("saved hotkeys refused ({err}); using the defaults");
            let d = Hotkeys::default();
            let b = assign(&d).unwrap_or_default();
            (d, b)
        }
    };
    let _ = register(app, &choice, bindings);
}

/// The global-shortcut plugin calls this for every registered hotkey.
pub fn on_shortcut<R: Runtime>(app: &AppHandle<R>, shortcut: &Shortcut, event: ShortcutEvent) {
    let Some(action) = app.state::<Registered>().action_for(shortcut) else {
        return;
    };
    let state = match event.state() {
        ShortcutState::Pressed => KeyState::Pressed,
        ShortcutState::Released => KeyState::Released,
    };
    if state == KeyState::Pressed {
        match action {
            Action::Summon => crate::summon::toggle(app),
            Action::Talk => crate::voice::on_press(app),
        }
    }
    let _ = app.emit(events::HOTKEY, HotkeyEvent { state, action });
}

/// The hotkeys and whether each is registered.
#[tauri::command]
pub fn get_hotkeys(app: AppHandle) -> HotkeyStatus {
    status(&app)
}

/// Change the hotkeys (`None` or empty switches one off). Refused if either does not parse or
/// both are the same; otherwise saved and registered, and the result says which registered.
#[tauri::command]
pub fn set_hotkeys(
    app: AppHandle,
    summon: Option<String>,
    talk: Option<String>,
) -> Result<HotkeyStatus, String> {
    let choice = Hotkeys { summon, talk };
    let bindings = assign(&choice)?;
    save(&app, &choice)?;
    Ok(register(&app, &choice, bindings))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_parse_and_differ() -> Result<(), String> {
        let b = assign(&Hotkeys::default())?;
        assert_eq!(b.len(), 2);
        assert_eq!(b[0].action, Action::Summon);
        assert_eq!(b[0].label, DEFAULT_SUMMON);
        assert_eq!(b[1].action, Action::Talk);
        assert_eq!(b[1].label, DEFAULT_TALK);
        Ok(())
    }

    #[test]
    fn nonsense_and_bare_keys_are_refused() {
        assert!(parse("Ctrl+Banana").is_err());
        assert!(parse("J").is_err());
        assert!(parse("F9").is_err());
        assert!(parse("Shift+F9").is_ok());
    }

    #[test]
    fn the_same_keys_twice_are_refused_however_written() {
        let choice = Hotkeys {
            summon: Some("Ctrl+Alt+J".into()),
            talk: Some("alt+control+KeyJ".into()),
        };
        assert!(assign(&choice).is_err());
    }

    #[test]
    fn empty_or_missing_switches_a_hotkey_off() -> Result<(), String> {
        let choice = Hotkeys {
            summon: Some("  ".into()),
            talk: None,
        };
        assert!(assign(&choice)?.is_empty());
        let choice = Hotkeys {
            summon: None,
            talk: Some("Ctrl+Shift+T".into()),
        };
        let b = assign(&choice)?;
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].action, Action::Talk);
        Ok(())
    }

    #[test]
    fn an_error_names_the_hotkey() {
        let choice = Hotkeys {
            summon: Some("Ctrl+Alt+J".into()),
            talk: Some("Ctrl+Nope".into()),
        };
        assert!(assign(&choice).is_err_and(|e| e.starts_with("talk hotkey")));
    }

    #[test]
    fn a_missing_field_in_the_file_takes_the_default() -> Result<(), serde_json::Error> {
        let h: Hotkeys = serde_json::from_str(r#"{"summon":"Ctrl+Shift+J"}"#)?;
        assert_eq!(h.summon.as_deref(), Some("Ctrl+Shift+J"));
        assert_eq!(h.talk.as_deref(), Some(DEFAULT_TALK));
        let off: Hotkeys = serde_json::from_str(r#"{"talk":null}"#)?;
        assert_eq!(off.talk, None);
        Ok(())
    }
}
