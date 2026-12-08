//! The ingress session: the cookie that lets Home Assistant's ingress proxy pass the app's
//! requests to the Jarvis core as the signed-in person.
//!
//! Home Assistant 2026.12 (`components/hassio/websocket_api.py`):
//! - `get_panels` lists the panels this person may see; an app's ingress panel has
//!   `component_name: "app"` and `config.addon` = its slug (`hassio/addon_panel.py`).
//! - `supervisor/ingress/info {slug}` gives `{name, slug, version, state, ingress_url}`.
//! - `supervisor/ingress/session {slug}` gives `{session}` bound to the caller's user id.
//! - `supervisor/ingress/validate_session {session}` extends it, or fails if it lapsed.
//!
//! All three refuse a non-admin with `unauthorized` when the panel is admin-only. In the
//! Supervisor a session lasts 15 minutes from its last validation (each proxied request
//! validates it too), so it is checked every 10 minutes and replaced when that fails or when a
//! request comes back 401.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jarvis_assist::{CommandError, Handle};
use serde_json::{json, Map, Value};
use tokio::sync::{watch, Mutex};
use url::Url;

use crate::error::CoreError;

/// Check the session this often; the Supervisor drops it 15 minutes after the last check.
pub const REFRESH_EVERY: Duration = Duration::from_secs(10 * 60);
/// Deadline for each `supervisor/ingress/*` command.
pub const COMMAND_DEADLINE: Duration = Duration::from_secs(10);
/// The cookie the Supervisor reads (`supervisor/api/const.py` `COOKIE_INGRESS`).
pub const COOKIE_NAME: &str = "ingress_session";
/// The path Home Assistant's frontend scopes the cookie to.
pub const COOKIE_PATH: &str = "/api/hassio_ingress/";

/// The current time in milliseconds since the Unix epoch. Passed in so tests can move it.
pub trait Clock: Send + Sync {
    fn now_ms(&self) -> u64;
}

/// The wall clock.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0)
    }
}

type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What the session needs from the Home Assistant connection. [`Handle`] is the real one.
pub trait Commands: Send + Sync {
    /// One WebSocket command and its result.
    fn command<'a>(
        &'a self,
        kind: &'a str,
        payload: Map<String, Value>,
        deadline: Duration,
    ) -> BoxFuture<'a, Result<Value, CommandError>>;
    /// The address the connection reached, or `None` while not connected.
    fn base(&self) -> Option<Url>;
    /// Home Assistant refused the sign-in, or nobody is signed in.
    fn signed_out(&self) -> bool;
}

impl Commands for Handle {
    fn command<'a>(
        &'a self,
        kind: &'a str,
        payload: Map<String, Value>,
        deadline: Duration,
    ) -> BoxFuture<'a, Result<Value, CommandError>> {
        Box::pin(Handle::command(self, kind, payload, deadline))
    }

    fn base(&self) -> Option<Url> {
        Handle::base(self)
    }

    fn signed_out(&self) -> bool {
        *self.status().borrow() == jarvis_assist::Status::SignedOut
    }
}

/// A usable session: the cookie value and where to send it.
#[derive(Clone, PartialEq, Eq)]
pub struct Ticket {
    /// The `ingress_session` cookie value. A secret: never logged.
    pub session: String,
    /// The app's ingress root on the address in use, ending in `/`, such as
    /// `https://ha.example.org/api/hassio_ingress/<token>/`.
    pub base: Url,
}

impl std::fmt::Debug for Ticket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Ticket")
            .field("session", &"<hidden>")
            .field("base", &self.base.origin().ascii_serialization())
            .finish()
    }
}

impl Ticket {
    /// The URL of a core route (`/health.json`) under the ingress root. `None` if joining would
    /// leave the root.
    pub fn url_for(&self, route: &str) -> Option<Url> {
        let url = self.base.join(route.trim_start_matches('/')).ok()?;
        (url.origin() == self.base.origin() && url.path().starts_with(self.base.path()))
            .then_some(url)
    }

    /// The `Cookie` header value.
    pub fn cookie(&self) -> String {
        format!("{COOKIE_NAME}={}", self.session)
    }
}

struct Live {
    session: String,
    /// The ingress root's path, such as `/api/hassio_ingress/<token>/`.
    path: String,
    checked_ms: u64,
}

#[derive(Default)]
struct State {
    slug: Option<String>,
    live: Option<Live>,
}

/// Obtains and keeps one ingress session for the Jarvis app.
pub struct IngressSession {
    commands: Arc<dyn Commands>,
    clock: Arc<dyn Clock>,
    /// The app's slug when known in advance; otherwise found from `get_panels`.
    fixed_slug: Option<String>,
    /// The end of the slug to look for: an app from a repository has the slug
    /// `<repository hash>_<slug>`, a local one `local_<slug>`.
    slug_hint: String,
    state: Mutex<State>,
    changed: watch::Sender<Option<Ticket>>,
}

impl IngressSession {
    pub fn new(
        commands: Arc<dyn Commands>,
        clock: Arc<dyn Clock>,
        fixed_slug: Option<String>,
        slug_hint: &str,
    ) -> Self {
        Self {
            commands,
            clock,
            fixed_slug,
            slug_hint: slug_hint.to_owned(),
            state: Mutex::new(State::default()),
            changed: watch::channel(None).0,
        }
    }

    /// The current session, as it changes (for the cookie in page windows). `None` when there is
    /// none, for example after [`Self::clear`].
    pub fn subscribe(&self) -> watch::Receiver<Option<Ticket>> {
        self.changed.subscribe()
    }

    /// A session that is valid now: the held one, checked if it is due, or a new one.
    pub async fn ticket(&self) -> Result<Ticket, CoreError> {
        if self.commands.signed_out() {
            return Err(CoreError::SignedOut);
        }
        let base = self.commands.base().ok_or(CoreError::Unreachable)?;
        let mut state = self.state.lock().await;
        let now = self.clock.now_ms();
        if let Some(live) = &state.live {
            let due = now.saturating_sub(live.checked_ms) >= millis(REFRESH_EVERY);
            if !due {
                return ticket(&base, live);
            }
            let session = live.session.clone();
            match self
                .run(
                    "supervisor/ingress/validate_session",
                    json!({ "session": session }),
                )
                .await
            {
                Ok(_) => {
                    if let Some(live) = state.live.as_mut() {
                        live.checked_ms = now;
                        return ticket(&base, live);
                    }
                }
                // Lapsed or unknown (the Supervisor restarted): get a new one below.
                Err(CoreError::CoreUnavailable) => state.live = None,
                Err(e) => return Err(e),
            }
        }
        let live = self.obtain(&mut state, now).await?;
        let t = ticket(&base, &live)?;
        state.live = Some(live);
        self.changed.send_replace(Some(t.clone()));
        Ok(t)
    }

    /// Check the session if it is due, so it does not lapse while a page window is open or
    /// nothing is being fetched. Call it every minute or so.
    pub async fn keep_alive(&self) -> Result<(), CoreError> {
        let held = self.state.lock().await.live.is_some();
        if held {
            self.ticket().await.map(|_| ())
        } else {
            Ok(())
        }
    }

    /// The ingress proxy refused `session` (401): drop it, so the next [`Self::ticket`] gets a
    /// new one. A session already replaced is left alone.
    pub async fn refused(&self, session: &str) {
        let mut state = self.state.lock().await;
        if state.live.as_ref().is_some_and(|l| l.session == session) {
            state.live = None;
            self.changed.send_replace(None);
        }
    }

    /// Forget everything (sign-out).
    pub async fn clear(&self) {
        *self.state.lock().await = State::default();
        self.changed.send_replace(None);
    }

    async fn obtain(&self, state: &mut State, now: u64) -> Result<Live, CoreError> {
        let slug = match (&self.fixed_slug, &state.slug) {
            (Some(s), _) | (None, Some(s)) => s.clone(),
            (None, None) => {
                let found = self.find_slug().await?;
                state.slug = Some(found.clone());
                found
            }
        };
        let info = self
            .run("supervisor/ingress/info", json!({ "slug": slug }))
            .await?;
        if info["state"].as_str() != Some("started") {
            return Err(CoreError::CoreUnavailable);
        }
        let path = info["ingress_url"]
            .as_str()
            .and_then(ingress_root)
            .ok_or(CoreError::CoreUnavailable)?;
        let made = self
            .run("supervisor/ingress/session", json!({ "slug": slug }))
            .await?;
        let session = made["session"]
            .as_str()
            .filter(|s| {
                !s.is_empty()
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
            .ok_or_else(|| CoreError::Protocol("no session in the answer".into()))?
            .to_owned();
        Ok(Live {
            session,
            path,
            checked_ms: now,
        })
    }

    /// The Jarvis app's slug, from the panels this person may see.
    async fn find_slug(&self) -> Result<String, CoreError> {
        let panels = self.run("get_panels", json!({})).await?;
        let hint = &self.slug_hint;
        let suffix = format!("_{hint}");
        panels
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
            .filter(|p| p["component_name"] == "app")
            .filter_map(|p| p["config"]["addon"].as_str())
            .find(|slug| *slug == hint.as_str() || slug.ends_with(&suffix))
            .map(str::to_owned)
            // No panel: not installed, its panel is turned off, or it is admin-only and this
            // person is not an admin (Home Assistant hides it from them).
            .ok_or(CoreError::CoreUnavailable)
    }

    async fn run(&self, kind: &str, payload: Value) -> Result<Value, CoreError> {
        let payload = match payload {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        self.commands
            .command(kind, payload, COMMAND_DEADLINE)
            .await
            .map_err(|e| CoreError::from_command(&e))
    }
}

fn millis(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

fn ticket(base: &Url, live: &Live) -> Result<Ticket, CoreError> {
    let base = base
        .join(&live.path)
        .map_err(|_| CoreError::Protocol("bad ingress path".into()))?;
    Ok(Ticket {
        session: live.session.clone(),
        base,
    })
}

/// `/api/hassio_ingress/<token>/` from an `ingress_url`, which may carry the app's
/// `ingress_entry` after the token (`supervisor/apps/app.py` `ingress_url`).
pub fn ingress_root(ingress_url: &str) -> Option<String> {
    let rest = ingress_url.strip_prefix(COOKIE_PATH)?;
    let token = rest.split('/').next()?;
    if token.is_empty()
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    Some(format!("{COOKIE_PATH}{token}/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_root_is_the_token_path_whatever_the_entry() {
        assert_eq!(
            ingress_root("/api/hassio_ingress/AbC-1_2/").as_deref(),
            Some("/api/hassio_ingress/AbC-1_2/")
        );
        assert_eq!(
            ingress_root("/api/hassio_ingress/tok/some/entry").as_deref(),
            Some("/api/hassio_ingress/tok/")
        );
        assert_eq!(ingress_root("/api/hassio_ingress//"), None);
        assert_eq!(ingress_root("/elsewhere/tok/"), None);
        assert_eq!(ingress_root("/api/hassio_ingress/../x/"), None);
    }

    #[test]
    fn routes_stay_under_the_root() {
        let t = Ticket {
            session: "TEST-SESSION".into(),
            base: Url::parse("https://ha.example.org/api/hassio_ingress/tok/")
                .unwrap_or_else(|e| panic!("{e}")),
        };
        assert_eq!(
            t.url_for("/health.json").map(|u| u.to_string()).as_deref(),
            Some("https://ha.example.org/api/hassio_ingress/tok/health.json")
        );
        assert_eq!(
            t.url_for("/evals/case?id=a")
                .map(|u| u.to_string())
                .as_deref(),
            Some("https://ha.example.org/api/hassio_ingress/tok/evals/case?id=a")
        );
        assert_eq!(t.url_for("/../../api/config"), None);
        assert_eq!(t.cookie(), "ingress_session=TEST-SESSION");
        assert!(!format!("{t:?}").contains("TEST-SESSION"));
    }
}
