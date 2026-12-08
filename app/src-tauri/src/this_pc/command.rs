//! The commands Jarvis may send this PC, and the checks every one must pass before anything runs
//! (card D-11). Pure: no I/O, time passed in.
//!
//! A command arrives as a Home Assistant notification on the PC's own push channel
//! (`session`). Its `data` must be exactly:
//!
//! ```json
//! {"jarvis_desk": 1, "id": "c-123", "action": "volume.set", "percent": 30}
//! ```
//!
//! and it runs only if the action is one of the closed set below, the person has switched its
//! capability on, (for `app.open`) the app id is on the person's allow-list, the id has not been
//! seen before, and fewer than [`RATE_MAX`] actions ran in the last [`RATE_WINDOW`]. Anything
//! else is refused with a [`Refusal`] and never executed.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::config::{is_app_id, AllowedApp, Config};

/// The key in the notification's `data` that marks a Jarvis Desk command, and its version.
pub const MARKER: &str = "jarvis_desk";
pub const PROTOCOL: u64 = 1;
/// The longest command id.
pub const MAX_ID: usize = 64;
/// How many recent ids are remembered to refuse a repeat.
pub const SEEN: usize = 256;
/// At most this many actions run in any [`RATE_WINDOW`].
pub const RATE_MAX: usize = 20;
pub const RATE_WINDOW: Duration = Duration::from_secs(60);

/// What the person switches on. One switch per kind of action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    Media,
    Volume,
    Apps,
    Lock,
}

impl Capability {
    pub const ALL: [Self; 4] = [Self::Media, Self::Volume, Self::Apps, Self::Lock];

    pub fn name(self) -> &'static str {
        match self {
            Self::Media => "media",
            Self::Volume => "volume",
            Self::Apps => "apps",
            Self::Lock => "lock",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKey {
    PlayPause,
    Next,
    Previous,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VolumeChange {
    Up,
    Down,
    /// Toggles mute, as the keyboard's mute key does.
    Mute,
    /// The master volume of the default output, 0 to 100.
    Set(u8),
}

/// The closed set of actions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Media(MediaKey),
    Volume(VolumeChange),
    /// An app from the allow-list, by the id the person's name for it gave.
    OpenApp(String),
    Lock,
}

/// Every action name a message may carry.
pub const ACTIONS: [&str; 10] = [
    "media.play_pause",
    "media.next",
    "media.previous",
    "media.stop",
    "volume.up",
    "volume.down",
    "volume.mute",
    "volume.set",
    "app.open",
    "pc.lock",
];

impl Action {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Media(MediaKey::PlayPause) => "media.play_pause",
            Self::Media(MediaKey::Next) => "media.next",
            Self::Media(MediaKey::Previous) => "media.previous",
            Self::Media(MediaKey::Stop) => "media.stop",
            Self::Volume(VolumeChange::Up) => "volume.up",
            Self::Volume(VolumeChange::Down) => "volume.down",
            Self::Volume(VolumeChange::Mute) => "volume.mute",
            Self::Volume(VolumeChange::Set(_)) => "volume.set",
            Self::OpenApp(_) => "app.open",
            Self::Lock => "pc.lock",
        }
    }

    pub fn capability(&self) -> Capability {
        match self {
            Self::Media(_) => Capability::Media,
            Self::Volume(_) => Capability::Volume,
            Self::OpenApp(_) => Capability::Apps,
            Self::Lock => Capability::Lock,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    pub id: String,
    pub action: Action,
}

/// Why a command was not run. The code goes back to Home Assistant and into the recent list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    /// A notification without the marker: not for Jarvis Desk.
    NotACommand,
    /// The marker names a protocol version this app does not speak.
    UnsupportedVersion,
    /// A field is missing, of the wrong type or out of range, or there is a field the protocol
    /// does not have (such as a path).
    Malformed,
    /// An action outside the closed set.
    UnknownAction,
    /// The person has not switched this kind of action on.
    SwitchedOff,
    /// The app id is not on the person's allow-list.
    AppNotAllowed,
    /// This id has been seen already.
    Duplicate,
    /// Too many actions in the last minute.
    TooMany,
    /// This system cannot do it (anything but Windows).
    NotSupported,
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotACommand => "not_a_command",
            Self::UnsupportedVersion => "unsupported_version",
            Self::Malformed => "malformed",
            Self::UnknownAction => "unknown_action",
            Self::SwitchedOff => "switched_off",
            Self::AppNotAllowed => "app_not_allowed",
            Self::Duplicate => "duplicate",
            Self::TooMany => "too_many",
            Self::NotSupported => "not_supported",
        }
    }
}

/// A refused message, with what of it could be read safely (both are echoed back only when they
/// passed their own check, so nothing arbitrary is reflected).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejected {
    pub id: Option<String>,
    pub action: Option<&'static str>,
    pub reason: Refusal,
}

/// A command that passed every check, with the allow-listed app resolved from the person's list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Approved {
    pub id: String,
    pub action: Action,
    pub app: Option<AllowedApp>,
}

fn is_command_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_ID
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

const FIELDS: [&str; 5] = [MARKER, "id", "action", "percent", "app"];

/// Read a push-channel event (the notification: `{message, title?, data?, hass_confirm_id?}`).
pub fn parse(event: &Value) -> Result<Command, Rejected> {
    let refuse =
        |id: Option<String>, action: Option<&'static str>, reason| Rejected { id, action, reason };
    let Some(data) = event.get("data").and_then(Value::as_object) else {
        return Err(refuse(None, None, Refusal::NotACommand));
    };
    let Some(version) = data.get(MARKER) else {
        return Err(refuse(None, None, Refusal::NotACommand));
    };
    if version.as_u64() != Some(PROTOCOL) {
        return Err(refuse(None, None, Refusal::UnsupportedVersion));
    }
    let id = data
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| is_command_id(s))
        .map(str::to_owned);
    let Some(id) = id else {
        return Err(refuse(None, None, Refusal::Malformed));
    };
    let Some(raw_action) = data.get("action").and_then(Value::as_str) else {
        return Err(refuse(Some(id), None, Refusal::Malformed));
    };
    let Some(&name) = ACTIONS.iter().find(|a| **a == raw_action) else {
        return Err(refuse(Some(id), None, Refusal::UnknownAction));
    };
    if data.keys().any(|k| !FIELDS.contains(&k.as_str())) {
        return Err(refuse(Some(id), Some(name), Refusal::Malformed));
    }
    match action_of(name, data) {
        Some(action) => Ok(Command { id, action }),
        None => Err(refuse(Some(id), Some(name), Refusal::Malformed)),
    }
}

/// The action for a known name. `None` when its fields are wrong: a field it does not take is
/// present, or one it needs is missing or out of range.
fn action_of(name: &str, data: &Map<String, Value>) -> Option<Action> {
    let has = |k: &str| data.contains_key(k);
    let plain = |a: Action| (!has("percent") && !has("app")).then_some(a);
    match name {
        "media.play_pause" => plain(Action::Media(MediaKey::PlayPause)),
        "media.next" => plain(Action::Media(MediaKey::Next)),
        "media.previous" => plain(Action::Media(MediaKey::Previous)),
        "media.stop" => plain(Action::Media(MediaKey::Stop)),
        "volume.up" => plain(Action::Volume(VolumeChange::Up)),
        "volume.down" => plain(Action::Volume(VolumeChange::Down)),
        "volume.mute" => plain(Action::Volume(VolumeChange::Mute)),
        "pc.lock" => plain(Action::Lock),
        "volume.set" => {
            if has("app") {
                return None;
            }
            let p = data.get("percent")?.as_u64().filter(|p| *p <= 100)?;
            Some(Action::Volume(VolumeChange::Set(u8::try_from(p).ok()?)))
        }
        "app.open" => {
            if has("percent") {
                return None;
            }
            let app = data.get("app")?.as_str().filter(|s| is_app_id(s))?;
            Some(Action::OpenApp(app.to_owned()))
        }
        _ => None,
    }
}

/// The checks that need memory: repeats and the rate limit. One per channel.
#[derive(Debug, Default)]
pub struct Gate {
    seen: VecDeque<String>,
    ran: VecDeque<Instant>,
}

impl Gate {
    /// Check a parsed command against the person's settings. The id is remembered whatever the
    /// outcome, so a repeat of a refused command is refused as a duplicate, never run later.
    pub fn check(
        &mut self,
        cmd: Command,
        cfg: &Config,
        now: Instant,
    ) -> Result<Approved, Rejected> {
        let name = cmd.action.name();
        let refuse = |reason| Rejected {
            id: Some(cmd.id.clone()),
            action: Some(name),
            reason,
        };
        if self.seen.contains(&cmd.id) {
            return Err(refuse(Refusal::Duplicate));
        }
        self.seen.push_back(cmd.id.clone());
        while self.seen.len() > SEEN {
            self.seen.pop_front();
        }
        if !cfg.switches.allows(cmd.action.capability()) {
            return Err(refuse(Refusal::SwitchedOff));
        }
        let app = match &cmd.action {
            Action::OpenApp(id) => match cfg.app(id) {
                Some(a) => Some(a.clone()),
                None => return Err(refuse(Refusal::AppNotAllowed)),
            },
            _ => None,
        };
        while self
            .ran
            .front()
            .is_some_and(|t| now.saturating_duration_since(*t) >= RATE_WINDOW)
        {
            self.ran.pop_front();
        }
        if self.ran.len() >= RATE_MAX {
            return Err(refuse(Refusal::TooMany));
        }
        self.ran.push_back(now);
        Ok(Approved {
            id: cmd.id,
            action: cmd.action,
            app,
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn event(data: Value) -> Value {
        json!({"message": "jarvis_desk", "data": data, "hass_confirm_id": "abc"})
    }

    fn reason(v: Value) -> Refusal {
        match parse(&event(v)) {
            Ok(c) => panic!("accepted {c:?}"),
            Err(r) => r.reason,
        }
    }

    fn all_on() -> Config {
        let mut c = Config::default();
        for cap in Capability::ALL {
            c.switches.set(cap, true);
        }
        c
    }

    #[test]
    fn every_action_in_the_closed_set_parses() -> Result<(), Rejected> {
        let cases = [
            (
                json!({"action": "media.play_pause"}),
                Action::Media(MediaKey::PlayPause),
            ),
            (
                json!({"action": "media.next"}),
                Action::Media(MediaKey::Next),
            ),
            (
                json!({"action": "media.previous"}),
                Action::Media(MediaKey::Previous),
            ),
            (
                json!({"action": "media.stop"}),
                Action::Media(MediaKey::Stop),
            ),
            (
                json!({"action": "volume.up"}),
                Action::Volume(VolumeChange::Up),
            ),
            (
                json!({"action": "volume.down"}),
                Action::Volume(VolumeChange::Down),
            ),
            (
                json!({"action": "volume.mute"}),
                Action::Volume(VolumeChange::Mute),
            ),
            (
                json!({"action": "volume.set", "percent": 0}),
                Action::Volume(VolumeChange::Set(0)),
            ),
            (
                json!({"action": "volume.set", "percent": 100}),
                Action::Volume(VolumeChange::Set(100)),
            ),
            (
                json!({"action": "app.open", "app": "editor_2"}),
                Action::OpenApp("editor_2".into()),
            ),
            (json!({"action": "pc.lock"}), Action::Lock),
        ];
        for (i, (mut data, want)) in cases.into_iter().enumerate() {
            data["jarvis_desk"] = json!(1);
            data["id"] = json!(format!("c-{i}"));
            let cmd = parse(&event(data))?;
            assert_eq!(cmd.action, want);
            assert_eq!(cmd.id, format!("c-{i}"));
            assert!(ACTIONS.contains(&cmd.action.name()));
        }
        Ok(())
    }

    #[test]
    fn plain_notifications_and_other_versions_are_not_commands() {
        assert_eq!(
            parse(&json!({"message": "Washing is done"})).map_err(|r| r.reason),
            Err(Refusal::NotACommand)
        );
        assert_eq!(
            reason(json!({"action": "pc.lock", "id": "a"})),
            Refusal::NotACommand
        );
        assert_eq!(
            reason(json!({"jarvis_desk": 2, "action": "pc.lock", "id": "a"})),
            Refusal::UnsupportedVersion
        );
        assert_eq!(
            reason(json!({"jarvis_desk": "1", "action": "pc.lock", "id": "a"})),
            Refusal::UnsupportedVersion
        );
        assert_eq!(
            parse(&json!("text")).map_err(|r| r.reason),
            Err(Refusal::NotACommand)
        );
    }

    #[test]
    fn malformed_payloads_are_refused() {
        let bad = [
            json!({"jarvis_desk": 1, "action": "pc.lock"}),
            json!({"jarvis_desk": 1, "id": "", "action": "pc.lock"}),
            json!({"jarvis_desk": 1, "id": "has space", "action": "pc.lock"}),
            json!({"jarvis_desk": 1, "id": "x".repeat(MAX_ID + 1), "action": "pc.lock"}),
            json!({"jarvis_desk": 1, "id": 7, "action": "pc.lock"}),
            json!({"jarvis_desk": 1, "id": "a", "action": 3}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.set"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.set", "percent": 101}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.set", "percent": -1}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.set", "percent": 50.5}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.set", "percent": "50"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "app.open"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "app.open", "app": "C:\\x\\evil.exe"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "app.open", "app": "Editor"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "app.open", "app": "editor", "path": "C:\\x.exe"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "pc.lock", "percent": 5}),
            json!({"jarvis_desk": 1, "id": "a", "action": "volume.up", "app": "editor"}),
            json!({"jarvis_desk": 1, "id": "a", "action": "media.next", "extra": true}),
        ];
        for b in bad {
            assert_eq!(reason(b.clone()), Refusal::Malformed, "{b}");
        }
    }

    #[test]
    fn actions_outside_the_closed_set_are_unknown_and_not_echoed() {
        for a in [
            "pc.shutdown",
            "clipboard.set",
            "keys.type",
            "file.open",
            "link.open",
            "PC.LOCK",
        ] {
            let r = parse(&event(json!({"jarvis_desk": 1, "id": "a", "action": a})));
            assert_eq!(
                r,
                Err(Rejected {
                    id: Some("a".into()),
                    action: None,
                    reason: Refusal::UnknownAction
                })
            );
        }
    }

    fn cmd(id: &str, action: Action) -> Command {
        Command {
            id: id.into(),
            action,
        }
    }

    #[test]
    fn switched_off_actions_are_refused() {
        let mut gate = Gate::default();
        let now = Instant::now();
        let cfg = Config::default();
        for (i, a) in [
            Action::Media(MediaKey::Next),
            Action::Volume(VolumeChange::Set(5)),
            Action::OpenApp("editor".into()),
            Action::Lock,
        ]
        .into_iter()
        .enumerate()
        {
            let r = gate.check(cmd(&format!("id{i}"), a), &cfg, now);
            assert_eq!(r.map_err(|r| r.reason), Err(Refusal::SwitchedOff));
        }
        let mut cfg = Config::default();
        cfg.switches.set(Capability::Volume, true);
        assert!(gate
            .check(cmd("v", Action::Volume(VolumeChange::Up)), &cfg, now)
            .is_ok());
        assert_eq!(
            gate.check(cmd("m", Action::Media(MediaKey::Stop)), &cfg, now)
                .map_err(|r| r.reason),
            Err(Refusal::SwitchedOff)
        );
    }

    #[test]
    fn apps_must_be_on_the_allow_list_and_resolve_to_its_path() -> Result<(), String> {
        let mut cfg = all_on();
        cfg.add_app("Editor", "C:\\Tools\\editor.exe".into())?;
        let mut gate = Gate::default();
        let now = Instant::now();
        let ok = gate
            .check(cmd("1", Action::OpenApp("editor".into())), &cfg, now)
            .map_err(|r| r.reason.code().to_owned())?;
        assert_eq!(
            ok.app.map(|a| a.path),
            Some(std::path::PathBuf::from("C:\\Tools\\editor.exe"))
        );
        let r = gate.check(cmd("2", Action::OpenApp("browser".into())), &cfg, now);
        assert_eq!(r.map_err(|r| r.reason), Err(Refusal::AppNotAllowed));
        // The apps switch off refuses even a listed app.
        cfg.switches.set(Capability::Apps, false);
        let r = gate.check(cmd("3", Action::OpenApp("editor".into())), &cfg, now);
        assert_eq!(r.map_err(|r| r.reason), Err(Refusal::SwitchedOff));
        Ok(())
    }

    #[test]
    fn a_repeated_id_never_runs_twice_even_after_a_refusal() {
        let mut gate = Gate::default();
        let now = Instant::now();
        let mut cfg = Config::default();
        assert_eq!(
            gate.check(cmd("same", Action::Lock), &cfg, now)
                .map_err(|r| r.reason),
            Err(Refusal::SwitchedOff)
        );
        cfg.switches.lock = true;
        assert_eq!(
            gate.check(cmd("same", Action::Lock), &cfg, now)
                .map_err(|r| r.reason),
            Err(Refusal::Duplicate)
        );
        assert!(gate.check(cmd("other", Action::Lock), &cfg, now).is_ok());
        assert_eq!(
            gate.check(cmd("other", Action::Lock), &cfg, now)
                .map_err(|r| r.reason),
            Err(Refusal::Duplicate)
        );
    }

    #[test]
    fn the_rate_limit_uses_the_clock_passed_in() {
        let mut gate = Gate::default();
        let cfg = all_on();
        let t0 = Instant::now();
        for i in 0..RATE_MAX {
            assert!(gate
                .check(
                    cmd(&format!("r{i}"), Action::Volume(VolumeChange::Up)),
                    &cfg,
                    t0
                )
                .is_ok());
        }
        assert_eq!(
            gate.check(
                cmd("late", Action::Volume(VolumeChange::Up)),
                &cfg,
                t0 + Duration::from_secs(59)
            )
            .map_err(|r| r.reason),
            Err(Refusal::TooMany)
        );
        assert!(gate
            .check(
                cmd("later", Action::Volume(VolumeChange::Up)),
                &cfg,
                t0 + RATE_WINDOW
            )
            .is_ok());
    }

    #[test]
    fn refusal_codes_are_stable() -> Result<(), serde_json::Error> {
        for r in [
            Refusal::NotACommand,
            Refusal::UnsupportedVersion,
            Refusal::Malformed,
            Refusal::UnknownAction,
            Refusal::SwitchedOff,
            Refusal::AppNotAllowed,
            Refusal::Duplicate,
            Refusal::TooMany,
            Refusal::NotSupported,
        ] {
            assert_eq!(serde_json::to_string(&r)?, format!("\"{}\"", r.code()));
        }
        Ok(())
    }
}
