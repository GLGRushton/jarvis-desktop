//! The core's read-only data through Home Assistant ingress (card D-6), as the signed-in person.
//!
//! Started by `house::restart` once there is a client, stopped on every restart, forgotten on
//! sign-out and sign-in. Commands for the window: `core_get(route)`, `core_act(tap)` (a tap on a
//! plugin screen, card D-8), `core_image(route)` and `open_house_page(path)`; event
//! `core_changed {topics}` from the core's invalidation stream.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use jarvis_assist::{Handle, Status};
use jarvis_core_client::session::{COOKIE_NAME, COOKIE_PATH};
use jarvis_core_client::sse::{self, Options};
use jarvis_core_client::{
    AllowList, Cache, CoreClient, CoreError, Fetched, IngressSession, SystemClock, Ticket,
};
use serde::Serialize;
use tauri::async_runtime::JoinHandle;
use tauri::webview::Cookie;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tokio::sync::Mutex;

use crate::events::CurrentStatus;

/// Invalidations from the core. Payload: [`Changed`].
pub const CORE_CHANGED: &str = "core_changed";
/// The end of the Jarvis app's slug (`<repository hash>_jarvis_core`).
pub const SLUG_HINT: &str = "jarvis_core";
/// The core's invalidation stream.
pub const EVENTS_ROUTE: &str = sse::DEFAULT_ROUTE;
/// Labels of the windows that show the core's own pages.
const PAGE_LABEL: &str = "house-page-";
/// How often the session is looked at (it is checked with Home Assistant every 10 minutes).
const KEEP_ALIVE_TICK: Duration = Duration::from_secs(60);
/// Invalidations arriving this close together go to the window as one event.
const COALESCE: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Serialize)]
pub struct Changed {
    /// Topics to refetch, such as `approvals`, `health`, `ui`, `plugins_changed`; `*` means
    /// everything (sent after every (re)connect of the stream).
    pub topics: Vec<String>,
}

/// The running core client, if there is one.
#[derive(Default)]
pub struct CoreData(Mutex<Option<Running>>);

struct Running {
    client: Arc<CoreClient>,
    tasks: Vec<JoinHandle<()>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        for t in &self.tasks {
            t.abort();
        }
    }
}

fn seed() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b)
}

fn cache<R: Runtime>(app: &AppHandle<R>) -> Option<Cache> {
    let dir = app.path().app_cache_dir().ok()?.join("core");
    Some(Cache::new(
        dir,
        jarvis_core_client::cache::DEFAULT_CAP_BYTES,
    ))
}

/// Start reading the core through `handle`'s connection. Replaces any earlier one.
pub async fn start<R: Runtime>(app: &AppHandle<R>, handle: Handle, http: reqwest::Client) {
    let clock = Arc::new(SystemClock);
    let mut status = handle.status();
    let session = Arc::new(IngressSession::new(
        Arc::new(handle),
        clock.clone(),
        None,
        SLUG_HINT,
    ));
    let client = Arc::new(CoreClient::new(
        http,
        session.clone(),
        cache(app),
        AllowList::default(),
        clock,
    ));
    let mut tasks = Vec::new();

    // Keep the session alive while anything (a page window, the stream) may rely on it.
    let s = session.clone();
    tasks.push(tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(KEEP_ALIVE_TICK).await;
            let _ = s.keep_alive().await;
        }
    }));

    // Follow the stream once the house is connected, and tell the window what changed.
    let (c, a) = (client.clone(), app.clone());
    tasks.push(tauri::async_runtime::spawn(async move {
        if status.wait_for(|s| *s == Status::Connected).await.is_err() {
            return;
        }
        let (mut rx, task) = sse::subscribe(c, Options::standard(EVENTS_ROUTE, seed()));
        while let Some(first) = rx.recv().await {
            let mut topics = vec![first.topic];
            tokio::time::sleep(COALESCE).await;
            while let Ok(more) = rx.try_recv() {
                if !topics.contains(&more.topic) {
                    topics.push(more.topic);
                }
            }
            let _ = a.emit_filter(CORE_CHANGED, Changed { topics }, not_a_page);
        }
        task.abort();
    }));

    // A new session (the old one lapsed) goes into any open page window's cookie.
    let mut changes = session.subscribe();
    let a = app.clone();
    tasks.push(tauri::async_runtime::spawn(async move {
        while changes.changed().await.is_ok() {
            let ticket = changes.borrow_and_update().clone();
            if let Some(t) = ticket {
                for w in page_windows(&a) {
                    if let Ok(c) = session_cookie(&t) {
                        let _ = w.set_cookie(c);
                    }
                }
            }
        }
    }));

    *app.state::<CoreData>().0.lock().await = Some(Running { client, tasks });
}

/// Stop (the client is being replaced). The cache stays.
pub async fn stop<R: Runtime>(app: &AppHandle<R>) {
    app.state::<CoreData>().0.lock().await.take();
}

/// Sign-out or sign-in: forget the session, the cached data and the open page windows.
pub async fn forget<R: Runtime>(app: &AppHandle<R>) {
    let running = app.state::<CoreData>().0.lock().await.take();
    match running {
        Some(r) => r.client.forget().await,
        None => {
            if let Some(c) = cache(app) {
                c.clear().await;
            }
        }
    }
    for w in page_windows(app) {
        let _ = w.close();
    }
    // The cookie lives in the shared WebView2 profile; take it out of there too.
    if let Some(main) = app.get_webview_window(crate::window::MAIN) {
        if let Ok(cookies) = main.cookies() {
            for c in cookies.into_iter().filter(|c| c.name() == COOKIE_NAME) {
                let _ = main.delete_cookie(c);
            }
        }
    }
}

fn not_a_page(t: &EventTarget) -> bool {
    match t {
        EventTarget::Window { label }
        | EventTarget::Webview { label }
        | EventTarget::WebviewWindow { label } => !label.starts_with(PAGE_LABEL),
        _ => true,
    }
}

fn page_windows<R: Runtime>(app: &AppHandle<R>) -> Vec<WebviewWindow<R>> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| label.starts_with(PAGE_LABEL))
        .map(|(_, w)| w)
        .collect()
}

async fn client<R: Runtime>(app: &AppHandle<R>) -> Result<Arc<CoreClient>, String> {
    if let Some(r) = app.state::<CoreData>().0.lock().await.as_ref() {
        return Ok(r.client.clone());
    }
    // No client: nobody signed in, nothing set up, or the certificate is unusable.
    let code = match app.state::<CurrentStatus>().get() {
        Status::NotSetUp | Status::SignedOut => CoreError::SignedOut,
        _ => CoreError::Unreachable,
    };
    Err(code.code().to_owned())
}

/// `core_get`: one allow-listed route as JSON. Errors are the codes of [`CoreError::code`].
pub async fn get<R: Runtime>(app: &AppHandle<R>, route: &str) -> Result<Fetched, String> {
    client(app)
        .await?
        .get_json(route)
        .await
        .map_err(|e| e.code().to_owned())
}

/// `core_act`: one tap on a plugin screen, `{ref, key, value?}`, posted to `/ui/v1/act` as the
/// signed-in person; the core's answer (`{result, toast?, undo?}`) comes back as it is. Anything
/// that is not a tap is refused before a request is made.
pub async fn act<R: Runtime>(
    app: &AppHandle<R>,
    tap: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let body = jarvis_core_client::act::tap_body(tap).ok_or(CoreError::RouteRefused.code())?;
    client(app)
        .await?
        .act(jarvis_core_client::route::ACT_ROUTE, &body)
        .await
        .map_err(|e| e.code().to_owned())
}

/// `core_image`: one of a plugin screen's pictures from the core's image proxy, as a `data:` URL
/// (the window's content security policy allows `img-src data:`).
pub async fn image<R: Runtime>(app: &AppHandle<R>, route: &str) -> Result<String, String> {
    client(app)
        .await?
        .get_image(route)
        .await
        .map(|p| p.data_url())
        .map_err(|e| e.code().to_owned())
}

/// The ingress cookie for the Home Assistant origin, as Home Assistant's own frontend sets it
/// (`ingress_session=<s>; path=/api/hassio_ingress/; SameSite=Strict`, `Secure` on HTTPS),
/// plus `HttpOnly`, since the core's pages run no script.
fn session_cookie(t: &Ticket) -> Result<Cookie<'static>, String> {
    let host = t.base.host_str().ok_or("no host")?;
    let secure = if t.base.scheme() == "https" {
        "; Secure"
    } else {
        ""
    };
    Cookie::parse(format!(
        "{COOKIE_NAME}={}; Domain={host}; Path={COOKIE_PATH}; SameSite=Strict; HttpOnly{secure}",
        t.session
    ))
    .map_err(|e| e.to_string())
}

static PAGE_COUNT: AtomicU64 = AtomicU64::new(0);

/// `open_house_page`: open one of the core's own pages (such as `/approvals/<id>`) in a window of
/// its own, signed in through the ingress cookie. The window may not leave the app's ingress
/// path, and gets no access to the app's commands (it is not in any capability).
pub async fn open_page<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<(), String> {
    let client = client(app).await?;
    let path = client
        .allow()
        .check(path)
        .ok_or(CoreError::RouteRefused.code())?;
    let ticket = client
        .session()
        .ticket()
        .await
        .map_err(|e| e.code().to_owned())?;
    let url = ticket
        .url_for(&path)
        .ok_or(CoreError::RouteRefused.code())?;
    let cookie = session_cookie(&ticket)?;
    let n = PAGE_COUNT.fetch_add(1, Ordering::Relaxed);
    let blank: tauri::Url = "about:blank".parse().map_err(|_| "bad url")?;
    let root = ticket.base.clone();
    let window =
        WebviewWindowBuilder::new(app, format!("{PAGE_LABEL}{n}"), WebviewUrl::External(blank))
            .title("Jarvis")
            .inner_size(900.0, 720.0)
            .on_document_title_changed(|w, title| {
                let title = title.trim();
                let _ = w.set_title(if title.is_empty() { "Jarvis" } else { title });
            })
            .on_navigation(move |to| {
                to.as_str() == "about:blank"
                    || (to.origin() == root.origin() && to.path().starts_with(root.path()))
            })
            .build()
            .map_err(|e| e.to_string())?;
    // The cookie goes into the webview's store before the first request to Home Assistant, so
    // no token ever appears in a URL.
    window.set_cookie(cookie).map_err(|e| e.to_string())?;
    window.navigate(url).map_err(|e| e.to_string())?;
    Ok(())
}
