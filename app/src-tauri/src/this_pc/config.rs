//! What the person has allowed on this PC: the four switches, the app allow-list and the name the
//! PC has in Home Assistant. Kept as `this-pc.json` in the app's config folder (never in the
//! repository). Nothing secret lives here: the webhook id Home Assistant gives at registration is
//! in Windows Credential Manager (`register::secret`).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::command::Capability;

/// The file in the app's config folder.
pub const FILE: &str = "this-pc.json";
/// The most apps the allow-list holds.
pub const MAX_APPS: usize = 32;
/// The longest name (and so id) of an allowed app.
pub const MAX_NAME: usize = 40;

/// The four switches. All off until the person turns one on (card D-11).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Switches {
    pub media: bool,
    pub volume: bool,
    pub apps: bool,
    pub lock: bool,
}

impl Switches {
    pub fn allows(&self, c: Capability) -> bool {
        match c {
            Capability::Media => self.media,
            Capability::Volume => self.volume,
            Capability::Apps => self.apps,
            Capability::Lock => self.lock,
        }
    }

    pub fn set(&mut self, c: Capability, on: bool) {
        match c {
            Capability::Media => self.media = on,
            Capability::Volume => self.volume = on,
            Capability::Apps => self.apps = on,
            Capability::Lock => self.lock = on,
        }
    }

    pub fn any_on(&self) -> bool {
        self.media || self.volume || self.apps || self.lock
    }

    /// The capabilities switched on, in a fixed order.
    pub fn on(&self) -> Vec<Capability> {
        Capability::ALL
            .into_iter()
            .filter(|c| self.allows(*c))
            .collect()
    }
}

/// One app Jarvis may open. Jarvis names it by `id`, which comes from the name the person gave;
/// the path never travels in a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AllowedApp {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub switches: Switches,
    pub apps: Vec<AllowedApp>,
    /// The device's name in Home Assistant; `None` uses the computer's name.
    pub device_name: Option<String>,
    /// The stable id this PC registers with, made once (random, not secret). Registering again
    /// with it updates the same Home Assistant device instead of adding another.
    pub device_id: Option<String>,
}

impl Config {
    pub fn app(&self, id: &str) -> Option<&AllowedApp> {
        self.apps.iter().find(|a| a.id == id)
    }

    /// Add an app under `name`. The id is the name made into lowercase letters, digits and `_`,
    /// with `_2`, `_3`... when taken. Returns the new entry.
    pub fn add_app(&mut self, name: &str, path: PathBuf) -> Result<AllowedApp, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Give the app a name.".into());
        }
        if name.chars().count() > MAX_NAME {
            return Err(format!("Keep the name to {MAX_NAME} characters."));
        }
        if self.apps.len() >= MAX_APPS {
            return Err(format!("The list holds at most {MAX_APPS} apps."));
        }
        check_exe_path(&path)?;
        let base = app_id(name).ok_or("Use some letters or digits in the name.")?;
        let mut id = base.clone();
        let mut n = 2;
        while self.app(&id).is_some() {
            id = format!("{base}_{n}");
            n += 1;
        }
        let app = AllowedApp {
            id,
            name: name.to_owned(),
            path,
        };
        self.apps.push(app.clone());
        Ok(app)
    }

    pub fn remove_app(&mut self, id: &str) -> bool {
        let before = self.apps.len();
        self.apps.retain(|a| a.id != id);
        self.apps.len() != before
    }

    /// Drop entries a hand-edited file might hold that the app would not have written.
    pub fn normalised(mut self) -> Self {
        let mut seen = Vec::new();
        self.apps.retain(|a| {
            let ok = is_app_id(&a.id) && check_exe_path(&a.path).is_ok() && !seen.contains(&a.id);
            if ok {
                seen.push(a.id.clone());
            }
            ok
        });
        self.apps.truncate(MAX_APPS);
        self.device_name = self
            .device_name
            .map(|n| n.trim().chars().take(MAX_NAME).collect::<String>())
            .filter(|n| !n.is_empty());
        self.device_id = self.device_id.filter(|d| is_device_id(d));
        self
    }
}

/// An app id from a name: lowercase ASCII letters and digits, other runs become one `_`.
pub fn app_id(name: &str) -> Option<String> {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('_') {
            out.push('_');
        }
    }
    let out = out.trim_end_matches('_').to_owned();
    let out: String = out.chars().take(MAX_NAME).collect();
    (!out.is_empty()).then_some(out)
}

/// The shape of an app id in a message: what [`app_id`] makes, plus a `_n` suffix.
pub fn is_app_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_NAME + 4
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn is_device_id(s: &str) -> bool {
    (16..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// An allowed app must be an absolute path to an `.exe`. Whether it exists is checked when it is
/// added and again before it is opened.
pub fn check_exe_path(path: &Path) -> Result<(), String> {
    let is_exe = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"));
    if !is_exe {
        return Err("Choose a program (.exe).".into());
    }
    if !looks_absolute(path) {
        return Err("Choose the program with its full path.".into());
    }
    Ok(())
}

/// `Path::is_absolute` follows the platform this runs on; the paths are Windows paths, so a drive
/// letter or a UNC prefix counts on any platform (the tests run on Linux).
fn looks_absolute(path: &Path) -> bool {
    if path.is_absolute() {
        return true;
    }
    let s = path.to_string_lossy();
    let b = s.as_bytes();
    (b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
        || s.starts_with("\\\\")
}

/// A new random device id (32 hex digits).
pub fn new_device_id() -> String {
    let mut b = [0u8; 16];
    let _ = getrandom::fill(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn read(path: &Path) -> Config {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Config>(&b).ok())
        .unwrap_or_default()
        .normalised()
}

pub fn write(path: &Path, c: &Config) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(c).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = "C:\\Program Files\\Example\\example.exe";

    #[test]
    fn everything_is_off_by_default() {
        let c = Config::default();
        assert!(!c.switches.any_on());
        assert!(c.apps.is_empty());
        for cap in Capability::ALL {
            assert!(!c.switches.allows(cap));
        }
    }

    #[test]
    fn app_ids_come_from_the_name_and_stay_unique() -> Result<(), String> {
        let mut c = Config::default();
        assert_eq!(c.add_app("  Music Player ", EXE.into())?.id, "music_player");
        assert_eq!(c.add_app("Music player!", EXE.into())?.id, "music_player_2");
        assert_eq!(c.add_app("Music-Player", EXE.into())?.id, "music_player_3");
        assert_eq!(c.add_app("Été 2", EXE.into())?.id, "t_2");
        assert!(c.add_app("!!!", EXE.into()).is_err());
        assert!(c.add_app("", EXE.into()).is_err());
        assert!(c.remove_app("music_player_2"));
        assert!(!c.remove_app("music_player_2"));
        assert_eq!(c.apps.len(), 3);
        Ok(())
    }

    #[test]
    fn only_full_exe_paths_are_accepted() {
        let mut c = Config::default();
        assert!(c.add_app("a", "notes.txt".into()).is_err());
        assert!(c.add_app("a", "example.exe".into()).is_err());
        assert!(c.add_app("a", "C:\\x\\script.bat".into()).is_err());
        assert!(c.add_app("a", "C:\\x\\TOOL.EXE".into()).is_ok());
        assert!(c.add_app("b", "\\\\server\\share\\tool.exe".into()).is_ok());
    }

    #[test]
    fn the_list_is_capped() -> Result<(), String> {
        let mut c = Config::default();
        for i in 0..MAX_APPS {
            c.add_app(&format!("app {i}"), EXE.into())?;
        }
        assert!(c.add_app("one more", EXE.into()).is_err());
        Ok(())
    }

    #[test]
    fn a_hand_edited_file_is_cleaned() {
        let c = Config {
            apps: vec![
                AllowedApp {
                    id: "ok".into(),
                    name: "Ok".into(),
                    path: EXE.into(),
                },
                AllowedApp {
                    id: "ok".into(),
                    name: "Twin".into(),
                    path: EXE.into(),
                },
                AllowedApp {
                    id: "Bad Id".into(),
                    name: "Bad".into(),
                    path: EXE.into(),
                },
                AllowedApp {
                    id: "script".into(),
                    name: "Script".into(),
                    path: "C:\\x\\run.cmd".into(),
                },
            ],
            device_name: Some("   ".into()),
            device_id: Some("not hex".into()),
            ..Config::default()
        }
        .normalised();
        assert_eq!(c.apps.len(), 1);
        assert_eq!(c.device_name, None);
        assert_eq!(c.device_id, None);
        assert!(is_device_id(&new_device_id()));
    }

    #[test]
    fn config_round_trips_and_a_missing_file_is_all_off() -> Result<(), String> {
        let dir = std::env::temp_dir().join(format!("jarvis-desk-this-pc-{}", std::process::id()));
        let path = dir.join(FILE);
        assert_eq!(read(&path), Config::default());
        let mut c = Config::default();
        c.switches.set(Capability::Volume, true);
        c.add_app("Editor", EXE.into())?;
        write(&path, &c)?;
        assert_eq!(read(&path), c);
        std::fs::write(&path, b"{ not json").map_err(|e| e.to_string())?;
        assert_eq!(read(&path), Config::default());
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }
}
