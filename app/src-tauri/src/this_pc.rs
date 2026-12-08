//! This PC (card D-11): the four things Jarvis may do on this computer, each switched on by the
//! person here, and nothing else. Media keys (play/pause, next, previous, stop), volume (up, down,
//! mute, set to a percentage), opening an app from the person's own allow-list, and locking.
//!
//! How Jarvis asks: the PC registers with Home Assistant's `mobile_app` integration as the
//! signed-in person (`register`), holds that device's local push channel open (`session`), and
//! the core sends a notification to `notify.mobile_app_<device>` whose `data` names the command
//! (`command`). Each outcome goes back as a `jarvis_desk_action_result` event through the
//! device's webhook. Nothing is registered until the person turns a switch on, and Home Assistant
//! queues nothing while the PC is away. See `docs/design/this-pc.md`.
//!
//! Anything that needs a person's yes is decided in the core's approvals before it is sent;
//! there is no decision path here. Logs carry action names and outcomes only.

mod command;
mod config;
mod register;
mod session;
#[cfg(windows)]
mod windows;

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use jarvis_assist::{backoff::Backoff, Status, TokenSource};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::watch;
use url::Url;

use crate::{credentials, house::House, settings, tls};
use command::{Approved, Capability, Gate, Refusal, Rejected};
use config::{Config, Switches};
use register::{secret, HttpError, Registration};
use session::End;

/// The page's view changed. Payload: [`View`].
pub const EVENT: &str = "this_pc";
/// How many outcomes the page lists (in memory only).
const RECENT_MAX: usize = 50;
/// How often a PC that is waiting for a connection looks again.
const WAIT_TICK: Duration = Duration::from_secs(5);

/// The push channel's state, for the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    /// Every switch is off: not registered, no channel.
    Off,
    /// Waiting for the house connection or a sign-in.
    Waiting,
    Connecting,
    /// Jarvis can reach this PC.
    Listening,
    /// Something failed; `note` says what. Retried with a growing pause.
    Error,
}

#[derive(Debug, Clone, Serialize)]
pub struct Recent {
    /// Increases by one per entry, for the page's list keys.
    pub seq: u64,
    pub at_ms: u64,
    /// An action name from the closed set, or `unknown`.
    pub action: String,
    /// `done`, `refused` or `failed`.
    pub outcome: &'static str,
    /// A refusal code, or `failed`.
    pub reason: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppView {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct View {
    pub switches: Switches,
    pub apps: Vec<AppView>,
    pub device_name: String,
    pub notify_service: String,
    pub channel: Channel,
    pub note: Option<String>,
    /// False on anything but Windows: every command is refused as `not_supported`.
    pub supported: bool,
    pub recent: Vec<Recent>,
}

/// Where the live channel reports to.
#[derive(Clone)]
struct Live {
    http: reqwest::Client,
    base: Url,
    webhook_id: String,
    device_id: String,
}

#[derive(Default)]
struct Inner {
    config: Option<Config>,
    channel: Option<(Channel, Option<String>)>,
    recent: VecDeque<Recent>,
    seq: u64,
    gate: Gate,
    live: Option<Live>,
}

pub struct ThisPc {
    inner: Mutex<Inner>,
    /// Bumped when the channel must start again (switches all off or on, a new name, a deleted
    /// registration).
    restart: watch::Sender<u64>,
}

impl Default for ThisPc {
    fn default() -> Self {
        Self {
            inner: Mutex::default(),
            restart: watch::channel(0).0,
        }
    }
}

impl ThisPc {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        match self.inner.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    fn bump(&self) {
        self.restart.send_modify(|n| *n = n.wrapping_add(1));
    }
}

fn config_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join(config::FILE))
}

/// The person's settings, read from disk on first use.
fn config<R: Runtime>(app: &AppHandle<R>) -> Config {
    let state = app.state::<ThisPc>();
    let mut inner = state.lock();
    if inner.config.is_none() {
        inner.config = Some(
            config_file(app)
                .map(|p| config::read(&p))
                .unwrap_or_default(),
        );
    }
    inner.config.clone().unwrap_or_default()
}

/// Change the settings, save them, tell the page and (when live) Home Assistant's sensor.
fn update<R: Runtime>(
    app: &AppHandle<R>,
    change: impl FnOnce(&mut Config) -> Result<(), String>,
) -> Result<View, String> {
    let before = config(app);
    let mut next = before.clone();
    change(&mut next)?;
    let path = config_file(app).ok_or("no config folder")?;
    config::write(&path, &next)?;
    let state = app.state::<ThisPc>();
    let live = {
        let mut inner = state.lock();
        inner.config = Some(next.clone());
        inner.live.clone()
    };
    if before.switches.any_on() != next.switches.any_on() || before.device_name != next.device_name
    {
        state.bump();
    } else if let Some(live) = live {
        let payload = register::sensor(&next);
        tauri::async_runtime::spawn(async move {
            let _ = register::webhook(&live.http, &live.base, &live.webhook_id, &payload).await;
        });
    }
    let v = view(app);
    let _ = app.emit(EVENT, v.clone());
    Ok(v)
}

fn device_name(cfg: &Config) -> String {
    cfg.device_name
        .clone()
        .unwrap_or_else(register::computer_name)
}

pub fn view<R: Runtime>(app: &AppHandle<R>) -> View {
    let cfg = config(app);
    let state = app.state::<ThisPc>();
    let inner = state.lock();
    let (channel, note) = inner.channel.clone().unwrap_or((Channel::Off, None));
    let name = device_name(&cfg);
    View {
        switches: cfg.switches,
        apps: cfg
            .apps
            .iter()
            .map(|a| AppView {
                id: a.id.clone(),
                name: a.name.clone(),
                path: a.path.to_string_lossy().into_owned(),
            })
            .collect(),
        notify_service: register::notify_service(&name),
        device_name: name,
        channel,
        note,
        supported: cfg!(windows),
        recent: inner.recent.iter().rev().cloned().collect(),
    }
}

fn set_channel<R: Runtime>(app: &AppHandle<R>, channel: Channel, note: Option<String>) {
    let state = app.state::<ThisPc>();
    let changed = {
        let mut inner = state.lock();
        let next = Some((channel, note));
        let changed = inner.channel != next;
        inner.channel = next;
        changed
    };
    if changed {
        eprintln!("this pc: channel {channel:?}");
        let _ = app.emit(EVENT, view(app));
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn seed() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b)
}

// ---- commands -----------------------------------------------------------------------------

/// Parse a pushed notification and check it against the person's settings.
pub(crate) fn decide(
    event: &Value,
    cfg: &Config,
    gate: &mut Gate,
    now: Instant,
) -> Result<Approved, Rejected> {
    let cmd = command::parse(event)?;
    gate.check(cmd, cfg, now)
}

/// Why an approved action did not happen.
enum Fail {
    /// Only built off Windows.
    #[cfg_attr(windows, allow(dead_code))]
    NotSupported,
    Failed,
}

#[cfg(windows)]
fn execute(a: &Approved) -> Result<(), Fail> {
    use command::Action;
    let r = match (&a.action, &a.app) {
        (Action::Media(k), _) => windows::media(*k),
        (Action::Volume(v), _) => windows::volume(*v),
        (Action::Lock, _) => windows::lock(),
        (Action::OpenApp(_), Some(app)) => {
            config::check_exe_path(&app.path).and_then(|()| windows::open(&app.path))
        }
        (Action::OpenApp(_), None) => Err("not on the list".into()),
    };
    // The message stays out of the log: it may name the program.
    r.map_err(|_| Fail::Failed)
}

#[cfg(not(windows))]
fn execute(a: &Approved) -> Result<(), Fail> {
    let _ = (&a.action, &a.app, Fail::Failed);
    Err(Fail::NotSupported)
}

fn record<R: Runtime>(
    app: &AppHandle<R>,
    id: Option<String>,
    action: Option<&'static str>,
    outcome: &'static str,
    reason: Option<&'static str>,
) {
    let name = action.unwrap_or("unknown");
    eprintln!(
        "this pc: {name} {outcome}{}",
        reason.map(|r| format!(" ({r})")).unwrap_or_default()
    );
    let state = app.state::<ThisPc>();
    let live = {
        let mut inner = state.lock();
        inner.seq += 1;
        let seq = inner.seq;
        inner.recent.push_back(Recent {
            seq,
            at_ms: now_ms(),
            action: name.to_owned(),
            outcome,
            reason,
        });
        while inner.recent.len() > RECENT_MAX {
            inner.recent.pop_front();
        }
        inner.live.clone()
    };
    let _ = app.emit(EVENT, view(app));
    if let Some(live) = live {
        let payload =
            register::result_event(&live.device_id, id.as_deref(), action, outcome, reason);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if register::webhook(&live.http, &live.base, &live.webhook_id, &payload).await
                == Err(HttpError::Gone)
            {
                // The device was deleted in Home Assistant: register again.
                secret::clear();
                app.state::<ThisPc>().bump();
            }
        });
    }
}

/// One notification from the push channel.
fn on_push<R: Runtime>(app: &AppHandle<R>, event: &Value) {
    let cfg = config(app);
    let decided = {
        let state = app.state::<ThisPc>();
        let mut inner = state.lock();
        decide(event, &cfg, &mut inner.gate, Instant::now())
    };
    match decided {
        Err(r) => record(app, r.id, r.action, "refused", Some(r.reason.code())),
        Ok(approved) => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let id = approved.id.clone();
                let name = approved.action.name();
                let ran = tauri::async_runtime::spawn_blocking(move || execute(&approved)).await;
                match ran {
                    Ok(Ok(())) => record(&app, Some(id), Some(name), "done", None),
                    Ok(Err(Fail::NotSupported)) => record(
                        &app,
                        Some(id),
                        Some(name),
                        "refused",
                        Some(Refusal::NotSupported.code()),
                    ),
                    Ok(Err(Fail::Failed)) | Err(_) => {
                        record(&app, Some(id), Some(name), "failed", Some("failed"));
                    }
                }
            });
        }
    }
}

// ---- the channel's lifetime ---------------------------------------------------------------

/// Start looking after the channel. Runs for the app's lifetime.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run(app).await });
}

enum Attempt {
    /// Not connected or not signed in yet.
    Waiting(Option<String>),
    Ended(End),
    Failed(String),
}

async fn run<R: Runtime>(app: AppHandle<R>) {
    let mut restart = app.state::<ThisPc>().restart.subscribe();
    let mut backoff = Backoff::standard(seed());
    loop {
        restart.borrow_and_update();
        if !config(&app).switches.any_on() {
            set_channel(&app, Channel::Off, None);
            if restart.changed().await.is_err() {
                return;
            }
            continue;
        }
        let attempt = attempt(&app, &mut restart).await;
        app.state::<ThisPc>().lock().live = None;
        let pause = match attempt {
            Attempt::Waiting(note) => {
                set_channel(&app, Channel::Waiting, note);
                WAIT_TICK
            }
            Attempt::Ended(End::Stopped) => {
                backoff.reset();
                continue;
            }
            Attempt::Ended(End::Unregistered) => {
                secret::clear();
                set_channel(&app, Channel::Connecting, None);
                backoff.next_delay()
            }
            Attempt::Ended(End::Lost) => {
                set_channel(&app, Channel::Waiting, None);
                backoff.next_delay()
            }
            Attempt::Ended(End::Refused(code)) => {
                set_channel(
                    &app,
                    Channel::Error,
                    Some(format!("Home Assistant refused the channel ({code}).")),
                );
                backoff.next_delay()
            }
            Attempt::Failed(note) => {
                set_channel(&app, Channel::Error, Some(note));
                backoff.next_delay()
            }
        };
        tokio::select! {
            () = tokio::time::sleep(pause) => {}
            r = restart.changed() => if r.is_err() { return },
        }
    }
}

fn tls_config<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<std::sync::Arc<rustls::ClientConfig>, String> {
    let s = settings::load(app);
    let cert = tls::client_certificate(s.client_certificate.as_deref())?;
    jarvis_assist::server::tls_config(cert).map_err(|e| e.to_string())
}

/// Register if needed, then hold the channel until it ends.
async fn attempt<R: Runtime>(app: &AppHandle<R>, restart: &mut watch::Receiver<u64>) -> Attempt {
    let house = app.state::<House>();
    let (Some(handle), Some(http)) = (house.handle().await, house.http().await) else {
        return Attempt::Waiting(None);
    };
    // Keep only the status and the address: holding the handle would keep a replaced client.
    let mut status = handle.status();
    let base = handle.base();
    drop(handle);
    let Some(base) = base.filter(|_| *status.borrow() == Status::Connected) else {
        return Attempt::Waiting(None);
    };
    let Some(credential) = credentials::load() else {
        return Attempt::Waiting(Some("Sign in first.".into()));
    };
    let token = match TokenSource::new(credential)
        .access_token(&http, &base)
        .await
    {
        Ok(t) => t,
        Err(jarvis_assist::ConnectError::SignedOut) => {
            return Attempt::Waiting(Some("Sign in again.".into()))
        }
        Err(_) => return Attempt::Waiting(None),
    };
    set_channel(app, Channel::Connecting, None);

    // A stable device id, made once.
    let mut cfg = config(app);
    let device_id = match cfg.device_id.clone() {
        Some(d) => d,
        None => {
            let d = config::new_device_id();
            let id = d.clone();
            if let Err(e) = update(app, move |c| {
                c.device_id = Some(id);
                Ok(())
            }) {
                return Attempt::Failed(e);
            }
            cfg.device_id = Some(d.clone());
            d
        }
    };
    let name = device_name(&cfg);
    let webhook_id = match secret::load().filter(|r| r.device_name == name) {
        Some(r) => r.webhook_id,
        None => {
            let body = register::registration_body(
                &device_id,
                &name,
                &app.package_info().version.to_string(),
            );
            match register::register(&http, &base, &token, &body).await {
                Ok(w) => {
                    eprintln!("this pc: registered");
                    let r = Registration {
                        webhook_id: w.clone(),
                        device_name: name.clone(),
                    };
                    if let Err(e) = secret::save(&r) {
                        return Attempt::Failed(e);
                    }
                    w
                }
                Err(HttpError::NotAllowed) => {
                    return Attempt::Failed(
                        "Home Assistant would not register this PC for you.".into(),
                    )
                }
                Err(HttpError::Unreachable) => return Attempt::Waiting(None),
                Err(HttpError::Gone) | Err(HttpError::Other(_)) => {
                    return Attempt::Failed(
                        "Home Assistant could not register this PC. Is the Mobile App integration loaded?"
                            .into(),
                    )
                }
            }
        }
    };
    let tls = match tls_config(app) {
        Ok(t) => t,
        Err(e) => return Attempt::Failed(e),
    };
    let (socket, _pump) = match session::connect(&base, &token, &tls).await {
        Ok(s) => s,
        Err(session::ConnectError::SignedOut) => {
            return Attempt::Waiting(Some("Sign in again.".into()))
        }
        Err(session::ConnectError::Unreachable) => return Attempt::Ended(End::Lost),
    };
    let live = Live {
        http,
        base,
        webhook_id: webhook_id.clone(),
        device_id,
    };
    app.state::<ThisPc>().lock().live = Some(live.clone());
    // A new channel starts with a new memory of ids: Home Assistant never replays.
    app.state::<ThisPc>().lock().gate = Gate::default();

    let stop = async {
        tokio::select! {
            _ = restart.changed() => {}
            _ = status.wait_for(|s| *s != Status::Connected) => {}
        }
    };
    let (a1, a2) = (app.clone(), app.clone());
    let sensor = register::sensor(&cfg);
    let end = session::serve(
        socket,
        &webhook_id,
        stop,
        move || {
            set_channel(&a1, Channel::Listening, None);
            tauri::async_runtime::spawn(async move {
                let _ = register::webhook(&live.http, &live.base, &live.webhook_id, &sensor).await;
            });
        },
        move |event| on_push(&a2, &event),
    )
    .await;
    Attempt::Ended(end)
}

// ---- Tauri commands -----------------------------------------------------------------------

#[tauri::command]
pub fn this_pc_get(app: AppHandle) -> View {
    view(&app)
}

/// Switch one kind of action on or off: `media`, `volume`, `apps` or `lock`.
#[tauri::command]
pub fn this_pc_set(app: AppHandle, capability: Capability, on: bool) -> Result<View, String> {
    update(&app, |c| {
        c.switches.set(capability, on);
        Ok(())
    })
}

/// Ask the person for a program with the Windows file dialog. `None` when they cancel.
#[tauri::command]
pub async fn this_pc_pick_app(app: AppHandle) -> Result<Option<String>, String> {
    pick(&app).await
}

#[cfg(windows)]
async fn pick(app: &AppHandle) -> Result<Option<String>, String> {
    let owner = app
        .get_webview_window(crate::window::MAIN)
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize);
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        let _ = tx.send(windows::pick_exe(owner));
    });
    rx.await
        .map_err(|_| "The file dialog closed unexpectedly.".to_owned())?
        .map(|p| p.map(|p| p.to_string_lossy().into_owned()))
}

#[cfg(not(windows))]
async fn pick(_app: &AppHandle) -> Result<Option<String>, String> {
    Err("Not supported on this system.".into())
}

/// Add a program to the allow-list under a name the person gives; the id Jarvis uses comes
/// from that name.
#[tauri::command]
pub fn this_pc_add_app(app: AppHandle, name: String, path: String) -> Result<View, String> {
    let path = PathBuf::from(path);
    config::check_exe_path(&path)?;
    if !path.is_file() {
        return Err("That program is not there.".into());
    }
    update(&app, |c| c.add_app(&name, path).map(|_| ()))
}

#[tauri::command]
pub fn this_pc_remove_app(app: AppHandle, id: String) -> Result<View, String> {
    update(&app, |c| {
        if c.remove_app(&id) {
            Ok(())
        } else {
            Err("That app is not on the list.".into())
        }
    })
}

/// The PC's name in Home Assistant (its notify service follows it). Empty uses the computer's
/// name. A new name registers the device again under it.
#[tauri::command]
pub fn this_pc_set_name(app: AppHandle, name: String) -> Result<View, String> {
    let name = name.trim().to_owned();
    if name.chars().count() > config::MAX_NAME {
        return Err(format!("Keep the name to {} characters.", config::MAX_NAME));
    }
    if !name.is_empty() && config::app_id(&name).is_none() {
        return Err("Use some letters or digits in the name.".into());
    }
    update(&app, |c| {
        c.device_name = (!name.is_empty()).then_some(name);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::command::{Action, MediaKey, VolumeChange};
    use super::*;

    /// The whole check, end to end, against scripted notifications as Home Assistant delivers
    /// them on the push channel.
    #[test]
    fn scripted_notifications_run_only_when_everything_allows_them() -> Result<(), String> {
        let push = |id: &str, extra: Value| {
            let mut data = json!({"jarvis_desk": 1, "id": id});
            if let (Some(d), Some(e)) = (data.as_object_mut(), extra.as_object()) {
                d.extend(e.clone());
            }
            json!({"message": "jarvis_desk", "data": data, "hass_confirm_id": "x"})
        };
        let mut cfg = Config::default();
        cfg.add_app("Editor", "C:\\Tools\\editor.exe".into())?;
        let mut gate = Gate::default();
        let t = Instant::now();
        let code = |r: Result<Approved, Rejected>| r.map(|a| a.action).map_err(|r| r.reason);

        // Nothing is on by default.
        assert_eq!(
            code(decide(
                &push("1", json!({"action": "pc.lock"})),
                &cfg,
                &mut gate,
                t
            )),
            Err(Refusal::SwitchedOff)
        );
        cfg.switches = Switches {
            media: true,
            volume: true,
            apps: true,
            lock: true,
        };
        assert_eq!(
            code(decide(
                &push("2", json!({"action": "media.play_pause"})),
                &cfg,
                &mut gate,
                t
            )),
            Ok(Action::Media(MediaKey::PlayPause))
        );
        assert_eq!(
            code(decide(
                &push("3", json!({"action": "volume.set", "percent": 40})),
                &cfg,
                &mut gate,
                t
            )),
            Ok(Action::Volume(VolumeChange::Set(40)))
        );
        assert_eq!(
            code(decide(
                &push("4", json!({"action": "app.open", "app": "editor"})),
                &cfg,
                &mut gate,
                t
            )),
            Ok(Action::OpenApp("editor".into()))
        );
        assert_eq!(
            code(decide(
                &push("5", json!({"action": "app.open", "app": "shell"})),
                &cfg,
                &mut gate,
                t
            )),
            Err(Refusal::AppNotAllowed)
        );
        assert_eq!(
            code(decide(
                &push("6", json!({"action": "pc.shutdown"})),
                &cfg,
                &mut gate,
                t
            )),
            Err(Refusal::UnknownAction)
        );
        assert_eq!(
            code(decide(
                &push("2", json!({"action": "media.play_pause"})),
                &cfg,
                &mut gate,
                t
            )),
            Err(Refusal::Duplicate)
        );
        assert_eq!(
            code(decide(&json!({"message": "Hello"}), &cfg, &mut gate, t)),
            Err(Refusal::NotACommand)
        );
        Ok(())
    }

    #[cfg(not(windows))]
    #[test]
    fn other_systems_refuse_every_action() {
        let a = Approved {
            id: "x".into(),
            action: Action::Lock,
            app: None,
        };
        assert!(matches!(execute(&a), Err(Fail::NotSupported)));
    }
}
