//! Windows toasts with buttons (card D-9): "approval needed", "upgrade ready" and "long job
//! finished". A click on the toast or its main button opens the main window at the right page
//! (a `navigate` event with the path); the decision itself is always made on the house's own
//! page, never in the toast.
//!
//! Built with `tauri-winrt-notification`, because Tauri's notification plugin has no action
//! buttons on Windows. Its XML is built through the WinRT DOM, so text is escaped there.
//!
//! The app's name on a toast comes from its AppUserModelID. The installer puts that id, the
//! bundle identifier `com.jarvis.desk`, on the Start menu shortcut. A build run from
//! `target\debug` or `target\release` has no such shortcut, and Windows drops toasts for an
//! unknown id, so those builds borrow PowerShell's id and the toast says "Windows PowerShell".
//!
//! When Windows says the person is busy (a full-screen game or video, presentation mode), toasts
//! wait and are shown when that ends, for up to [`HOLD_FOR`].

use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime};

/// Kinds of toast, each with its page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    ApprovalNeeded,
    UpgradeReady,
    JobFinished,
    Test,
}

/// A toast before it is handed to Windows. Pure, so the content is tested on any platform.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spec {
    pub kind: Kind,
    /// Replaces an earlier toast with the same tag while it is waiting (see [`Pending`]).
    pub tag: String,
    pub title: String,
    pub body: String,
    /// Where a click on the toast's body goes.
    pub open: String,
    /// (label, action) in order; actions are [`Action`] strings.
    pub buttons: Vec<(String, String)>,
    /// Stay on screen until acted on (approvals hold a request up).
    pub stays: bool,
}

/// What a toast's button or body asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Open(String),
    Dismiss,
}

const OPEN_PREFIX: &str = "open:";
const DISMISS: &str = "dismiss";

impl Action {
    pub fn encode(&self) -> String {
        match self {
            Self::Open(path) => format!("{OPEN_PREFIX}{path}"),
            Self::Dismiss => DISMISS.to_owned(),
        }
    }

    /// The activation argument from Windows: `None` (a click on the body) means `default`.
    /// Anything unknown or not a page path is ignored.
    pub fn parse(args: Option<&str>, default: &str) -> Option<Self> {
        match args {
            None => Some(Self::Open(default.to_owned())),
            Some(DISMISS) => Some(Self::Dismiss),
            Some(a) => a
                .strip_prefix(OPEN_PREFIX)
                .filter(|p| p.starts_with('/') && !p.starts_with("//"))
                .map(|p| Self::Open(p.to_owned())),
        }
    }
}

/// An id made safe for a path segment: letters, digits, `-`, `_` and `.` kept, the rest
/// percent-encoded.
pub fn segment(id: &str) -> String {
    let mut out = String::with_capacity(id.len());
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Text Windows shows is kept short: the toast truncates anyway, and a summary is not a
/// transcript.
fn short(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let cut: String = text.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

const BODY_MAX: usize = 180;

impl Spec {
    pub fn approval_needed(id: &str, summary: &str) -> Self {
        let open = format!("/approvals/{}", segment(id));
        Self {
            kind: Kind::ApprovalNeeded,
            tag: format!("approval-{}", segment(id)),
            title: "Jarvis needs your approval".into(),
            body: short(summary, BODY_MAX),
            buttons: vec![
                ("Review".into(), Action::Open(open.clone()).encode()),
                ("Later".into(), Action::Dismiss.encode()),
            ],
            open,
            stays: true,
        }
    }

    pub fn upgrade_ready(id: &str, summary: &str) -> Self {
        let open = format!("/upgrades/{}", segment(id));
        Self {
            kind: Kind::UpgradeReady,
            tag: format!("upgrade-{}", segment(id)),
            title: "An upgrade is ready".into(),
            body: short(summary, BODY_MAX),
            buttons: vec![("See the plan".into(), Action::Open(open.clone()).encode())],
            open,
            stays: false,
        }
    }

    /// The Settings page's "Send a test notification".
    pub fn test() -> Self {
        Self {
            kind: Kind::Test,
            tag: "test".into(),
            title: "Notifications are working".into(),
            body: "Approvals, upgrades and finished jobs will appear like this.".into(),
            buttons: vec![(
                "Open settings".into(),
                Action::Open("/settings".into()).encode(),
            )],
            open: "/settings".into(),
            stays: false,
        }
    }

    pub fn job_finished(id: &str, summary: &str) -> Self {
        let open = format!("/activity/{}", segment(id));
        Self {
            kind: Kind::JobFinished,
            tag: format!("job-{}", segment(id)),
            title: "That job is finished".into(),
            body: short(summary, BODY_MAX),
            buttons: vec![("Show me".into(), Action::Open(open.clone()).encode())],
            open,
            stays: false,
        }
    }
}

/// What happened to a toast.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Shown,
    /// Windows says the person is busy; it will be shown when they are not.
    Held,
    /// Not Windows, or Windows refused it.
    NotShown,
}

/// `SHQueryUserNotificationState` values that mean "do not interrupt": busy (full screen),
/// a full-screen Direct3D app, presentation mode, a full-screen Store app. "Not present"
/// (locked) and "quiet time" are left to Windows, which queues toasts to the Notification
/// Centre itself.
pub fn busy(state: i32) -> bool {
    matches!(state, 2..=4 | 7)
}

/// The id to show toasts under: the installed app's, or PowerShell's for a build run from the
/// cargo target folder (the same test Tauri's notification plugin uses).
pub fn app_id<'a>(identifier: &'a str, exe_dir: &Path) -> &'a str {
    let dev = ["debug", "release"].iter().any(|profile| {
        exe_dir.file_name().is_some_and(|n| n == *profile)
            && exe_dir
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|n| n == "target" || is_target_triple(n))
    });
    if dev {
        POWERSHELL_APP_ID
    } else {
        identifier
    }
}

/// `target\x86_64-pc-windows-msvc\release` is a dev build too.
fn is_target_triple(name: &std::ffi::OsStr) -> bool {
    name.to_str().is_some_and(|n| n.contains("-pc-windows-"))
}

/// PowerShell's AppUserModelID (the same value as `tauri_winrt_notification::Toast::POWERSHELL_APP_ID`).
pub const POWERSHELL_APP_ID: &str =
    "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

/// How long a held toast waits for the person to stop being busy.
pub const HOLD_FOR: Duration = Duration::from_secs(30 * 60);
/// How often Windows is asked again while toasts are held.
pub const RECHECK_EVERY: Duration = Duration::from_secs(20);

/// Toasts waiting while the person is busy. One per tag (a newer one replaces an older one).
#[derive(Debug, Default)]
pub struct Pending {
    items: Vec<(Instant, Spec)>,
}

impl Pending {
    pub fn hold(&mut self, spec: Spec, now: Instant) {
        self.items.retain(|(_, s)| s.tag != spec.tag);
        self.items.push((now, spec));
    }

    /// The toasts still worth showing, oldest first; the queue is emptied.
    pub fn release(&mut self, now: Instant) -> Vec<Spec> {
        std::mem::take(&mut self.items)
            .into_iter()
            .filter(|(at, _)| now.saturating_duration_since(*at) <= HOLD_FOR)
            .map(|(_, s)| s)
            .collect()
    }

    /// Drop toasts that waited longer than [`HOLD_FOR`].
    pub fn expire(&mut self, now: Instant) {
        self.items
            .retain(|(at, _)| now.saturating_duration_since(*at) <= HOLD_FOR);
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

/// App state: the held toasts, and whether a re-check is already running.
#[derive(Debug, Default)]
pub struct Toasts(Mutex<(Pending, bool)>);

fn with_toasts<T>(app: &AppHandle<impl Runtime>, f: impl FnOnce(&mut (Pending, bool)) -> T) -> T {
    let state = app.state::<Toasts>();
    let mut guard = match state.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    };
    f(&mut guard)
}

/// "Approval needed" for approval `id`. Its buttons open `/approvals/<id>`.
#[allow(dead_code)] // Called by the core data client (card D-6) when its stream reports one.
pub fn approval_needed<R: Runtime>(app: &AppHandle<R>, id: &str, summary: &str) -> Outcome {
    notify(app, Spec::approval_needed(id, summary))
}

/// "An upgrade is ready" for upgrade `id` (`/upgrades/<id>`).
#[allow(dead_code)] // Called by the core data client (card D-6) when its stream reports one.
pub fn upgrade_ready<R: Runtime>(app: &AppHandle<R>, id: &str, summary: &str) -> Outcome {
    notify(app, Spec::upgrade_ready(id, summary))
}

/// "That job is finished" for a long job `id` (`/activity/<id>`).
#[allow(dead_code)] // Called by the core data client (card D-6) when its stream reports one.
pub fn job_finished<R: Runtime>(app: &AppHandle<R>, id: &str, summary: &str) -> Outcome {
    notify(app, Spec::job_finished(id, summary))
}

/// Show a toast now, or hold it while Windows says the person is busy or do not disturb is on.
pub fn notify<R: Runtime>(app: &AppHandle<R>, spec: Spec) -> Outcome {
    if hold_now(person_is_busy(), crate::surface_cmds::do_not_disturb(app)) {
        let start_recheck = with_toasts(app, |(pending, running)| {
            pending.hold(spec, Instant::now());
            !std::mem::replace(running, true)
        });
        if start_recheck {
            recheck_until_free(app.clone());
        }
        return Outcome::Held;
    }
    show(app, &spec)
}

fn recheck_until_free<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(RECHECK_EVERY).await;
            if hold_now(person_is_busy(), crate::surface_cmds::do_not_disturb(&app)) {
                // Give up on toasts that waited too long, and stop when none are left.
                let done = with_toasts(&app, |(pending, running)| {
                    pending.expire(Instant::now());
                    let empty = pending.is_empty();
                    if empty {
                        *running = false;
                    }
                    empty
                });
                if done {
                    return;
                }
                continue;
            }
            let ready = with_toasts(&app, |(pending, running)| {
                *running = false;
                pending.release(Instant::now())
            });
            for spec in ready {
                let _ = show(&app, &spec);
            }
            return;
        }
    });
}

/// Whether a toast waits: while Windows says the person is busy (D46), or do not disturb is on.
pub fn hold_now(busy: bool, do_not_disturb: bool) -> bool {
    busy || do_not_disturb
}

/// Do not disturb ended: show what was held, unless Windows still says the person is busy (the
/// re-check then shows them later).
pub fn release_held<R: Runtime>(app: &AppHandle<R>) {
    if person_is_busy() {
        return;
    }
    let ready = with_toasts(app, |(pending, _)| pending.release(Instant::now()));
    for spec in ready {
        let _ = show(app, &spec);
    }
}

/// Show a test toast now (Settings). The answer says whether Windows took it.
#[tauri::command]
pub fn toast_test(app: AppHandle) -> Outcome {
    notify(&app, Spec::test())
}

fn person_is_busy() -> bool {
    notification_state().is_some_and(busy)
}

#[cfg(windows)]
fn notification_state() -> Option<i32> {
    crate::win32::notification_state()
}

#[cfg(not(windows))]
fn notification_state() -> Option<i32> {
    None
}

/// Hand a toast to Windows under the right id; a click opens the main window at its page.
fn show<R: Runtime>(app: &AppHandle<R>, spec: &Spec) -> Outcome {
    let identifier = app.config().identifier.clone();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_default();
    let handle = app.clone();
    let default = spec.open.clone();
    let on_activated = move |args: Option<String>| {
        if let Some(Action::Open(path)) = Action::parse(args.as_deref(), &default) {
            crate::surfaces::open_main_at(&handle, &path);
        }
    };
    match deliver(app_id(&identifier, &exe_dir), spec, on_activated) {
        Ok(()) => Outcome::Shown,
        Err(err) => {
            eprintln!("toast not shown ({:?}): {err}", spec.kind);
            Outcome::NotShown
        }
    }
}

#[cfg(windows)]
fn deliver(
    app_id: &str,
    spec: &Spec,
    on_activated: impl Fn(Option<String>) + Send + 'static,
) -> Result<(), String> {
    use tauri_winrt_notification::{Scenario, Toast};

    let mut toast = Toast::new(app_id).title(&spec.title).text1(&spec.body);
    if spec.stays {
        toast = toast.scenario(Scenario::Reminder);
    }
    for (label, action) in &spec.buttons {
        toast = toast.add_button(label, action);
    }
    toast
        .on_activated(move |args| {
            on_activated(args);
            Ok(())
        })
        .show()
        .map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn deliver(
    _app_id: &str,
    _spec: &Spec,
    _on_activated: impl Fn(Option<String>) + Send + 'static,
) -> Result<(), String> {
    Err("toasts are Windows-only".into())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn an_approval_toast_opens_its_approval() {
        let s = Spec::approval_needed("a1b2", "Turn the heating up to 23 °C");
        assert_eq!(s.title, "Jarvis needs your approval");
        assert_eq!(s.body, "Turn the heating up to 23 °C");
        assert_eq!(s.open, "/approvals/a1b2");
        assert_eq!(
            s.buttons,
            [
                ("Review".to_owned(), "open:/approvals/a1b2".to_owned()),
                ("Later".to_owned(), "dismiss".to_owned())
            ]
        );
        assert!(s.stays);
    }

    #[test]
    fn upgrade_and_job_toasts_open_their_pages() {
        let u = Spec::upgrade_ready("u-9", "Faster replies");
        assert_eq!(u.open, "/upgrades/u-9");
        assert_eq!(u.buttons[0].1, "open:/upgrades/u-9");
        assert!(!u.stays);
        let j = Spec::job_finished("job_3", "The research is ready");
        assert_eq!(j.open, "/activity/job_3");
        assert_eq!(j.tag, "job-job_3");
    }

    #[test]
    fn ids_cannot_escape_their_path_segment() {
        assert_eq!(segment("../x?y#z"), "..%2Fx%3Fy%23z");
        let s = Spec::approval_needed("a/b", "x");
        assert_eq!(s.open, "/approvals/a%2Fb");
    }

    #[test]
    fn long_summaries_are_shortened() {
        let long = "word ".repeat(100);
        let s = Spec::job_finished("1", &long);
        assert!(s.body.chars().count() <= BODY_MAX);
        assert!(s.body.ends_with('…'));
    }

    #[test]
    fn activation_arguments_parse() {
        assert_eq!(
            Action::parse(None, "/approvals/1"),
            Some(Action::Open("/approvals/1".into()))
        );
        assert_eq!(
            Action::parse(Some("open:/upgrades/2"), "/x"),
            Some(Action::Open("/upgrades/2".into()))
        );
        assert_eq!(Action::parse(Some("dismiss"), "/x"), Some(Action::Dismiss));
        assert_eq!(Action::parse(Some("open:https://evil"), "/x"), None);
        assert_eq!(Action::parse(Some("open://evil"), "/x"), None);
        assert_eq!(Action::parse(Some("something"), "/x"), None);
        let a = Action::Open("/a".into());
        assert_eq!(Action::parse(Some(&a.encode()), "/x"), Some(a));
    }

    #[test]
    fn do_not_disturb_holds_toasts_like_a_busy_person() {
        assert!(!hold_now(false, false));
        assert!(hold_now(true, false));
        assert!(hold_now(false, true));
        assert!(hold_now(true, true));
    }

    #[test]
    fn busy_states_hold_toasts() {
        // 1 not present, 2 busy, 3 D3D full screen, 4 presentation, 5 accepts, 6 quiet, 7 app.
        let held: Vec<i32> = (1..=7).filter(|s| busy(*s)).collect();
        assert_eq!(held, [2, 3, 4, 7]);
    }

    #[test]
    fn dev_builds_borrow_powershells_id() {
        let id = "com.jarvis.desk";
        let p = |s: &str| PathBuf::from(s);
        assert_eq!(app_id(id, &p("/repo/target/debug")), POWERSHELL_APP_ID);
        assert_eq!(app_id(id, &p("/repo/target/release")), POWERSHELL_APP_ID);
        assert_eq!(
            app_id(id, &p("/repo/target/x86_64-pc-windows-msvc/release")),
            POWERSHELL_APP_ID
        );
        assert_eq!(app_id(id, &p("/home/x/AppData/Local/Jarvis Desk")), id);
        assert_eq!(app_id(id, &p("/somewhere/release")), id);
    }

    #[cfg(windows)]
    #[test]
    fn our_powershell_id_matches_the_crates() {
        assert_eq!(
            POWERSHELL_APP_ID,
            tauri_winrt_notification::Toast::POWERSHELL_APP_ID
        );
    }

    #[test]
    fn held_toasts_keep_the_newest_per_tag_and_expire() {
        let mut p = Pending::default();
        let t0 = Instant::now();
        p.hold(Spec::approval_needed("1", "old"), t0);
        p.hold(Spec::job_finished("2", "job"), t0);
        p.hold(
            Spec::approval_needed("1", "new"),
            t0 + Duration::from_secs(1),
        );
        let out = p.release(t0 + Duration::from_secs(2));
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].tag, "job-2");
        assert_eq!(out[1].body, "new");
        assert!(p.is_empty());

        p.hold(Spec::approval_needed("3", "x"), t0);
        p.expire(t0 + HOLD_FOR);
        assert!(!p.is_empty(), "kept until it has waited too long");
        assert!(p.release(t0 + HOLD_FOR + Duration::from_secs(1)).is_empty());
    }
}
