//! The connection to Home Assistant (card D-2): sign-in, the client's lifetime and its status.

use std::sync::Arc;

use jarvis_assist::{
    auth, server, Credential, Handle, PendingSignIn, Request, Server, Status, TokenSource,
    TurnOptions,
};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{mpsc, Mutex};

use crate::{core_data, credentials, events, settings, tls, voice};

/// The running client, if there is one. Replacing it drops the old one, which closes its socket.
#[derive(Default)]
pub struct House(Mutex<Running>);

#[derive(Default)]
struct Running {
    handle: Option<Handle>,
    http: Option<reqwest::Client>,
    server: Option<Server>,
}

impl House {
    pub async fn handle(&self) -> Option<Handle> {
        self.0.lock().await.handle.clone()
    }

    pub async fn http(&self) -> Option<reqwest::Client> {
        self.0.lock().await.http.clone()
    }
}

fn seed() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b)
}

fn tls_for(s: &settings::Settings) -> Result<Arc<rustls::ClientConfig>, String> {
    let cert = tls::client_certificate(s.client_certificate.as_deref())?;
    server::tls_config(cert).map_err(|e| e.to_string())
}

/// (Re)start the client from the saved settings and credential. `token` is the access token a
/// sign-in has just given, so the first connection needs no refresh.
pub async fn restart<R: Runtime>(app: &AppHandle<R>, token: Option<auth::AccessToken>) {
    core_data::stop(app).await;
    let house = app.state::<House>();
    let mut running = house.0.lock().await;
    *running = Running::default();
    let s = settings::load(app);
    let Ok(server) = Server::parse(&s.addresses) else {
        events::set_status(app, Status::NotSetUp);
        return;
    };
    let tls = match tls_for(&s) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("client certificate unusable: {e}");
            events::set_status(app, Status::CertificateRefused);
            return;
        }
    };
    running.http = server::http_client(&tls).ok();
    running.server = Some(server.clone());
    let Some(credential) = credentials::load() else {
        events::set_status(app, Status::SignedOut);
        return;
    };
    let tokens = match token {
        Some(t) => TokenSource::with_access_token(credential, t),
        None => TokenSource::new(credential),
    };
    let opts = TurnOptions {
        pipeline: s.pipeline.clone(),
        speak: s.speak_replies,
        ..TurnOptions::default()
    };
    let Ok(handle) = jarvis_assist::spawn(server, tokens, tls, opts, seed()) else {
        events::set_status(app, Status::Unreachable);
        return;
    };
    let mut status = handle.status();
    if let Some(http) = running.http.clone() {
        core_data::start(app, handle.clone(), http).await;
    }
    running.handle = Some(handle);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let now = *status.borrow_and_update();
            events::set_status(&app, now);
            // Ends when the client is replaced or dropped.
            if status.changed().await.is_err() {
                return;
            }
        }
    });
}

/// The first address that answers over HTTP, for the browser sign-in: at home the LAN address,
/// away the tunnel.
async fn reachable(http: &reqwest::Client, server: &Server) -> Option<url::Url> {
    for base in server.addresses() {
        let probe = base.join("/manifest.json").ok()?;
        let ok = http
            .get(probe)
            .timeout(std::time::Duration::from_secs(3))
            .send()
            .await
            .is_ok();
        if ok {
            return Some(base.clone());
        }
    }
    None
}

/// Sign in in the browser (OAuth with a loopback redirect and PKCE; spike D-0).
pub async fn sign_in<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let s = settings::load(app);
    let server = Server::parse(&s.addresses).map_err(|e| e.to_string())?;
    let http = server::http_client(&tls_for(&s)?).map_err(|e| e.to_string())?;
    let base = reachable(&http, &server)
        .await
        .ok_or("Home Assistant cannot be reached")?;
    let pending = PendingSignIn::start(&base)
        .await
        .map_err(|e| e.to_string())?;
    app.opener()
        .open_url(pending.authorize_url().as_str(), None::<&str>)
        .map_err(|e| e.to_string())?;
    let (credential, token) = pending.finish(&http).await.map_err(|e| e.to_string())?;
    core_data::forget(app).await;
    credentials::save(&credential)?;
    restart(app, Some(token)).await;
    Ok(())
}

/// The fallback: a long-lived token the person made on their Home Assistant profile page.
pub async fn sign_in_with_token<R: Runtime>(
    app: &AppHandle<R>,
    token: String,
) -> Result<(), String> {
    let token = token.trim().to_owned();
    if token.is_empty() {
        return Err("Paste the token first.".into());
    }
    core_data::forget(app).await;
    credentials::save(&Credential::LongLived { token })?;
    restart(app, None).await;
    Ok(())
}

/// Sign out: revoke the refresh token where Home Assistant can be reached, then forget it.
pub async fn sign_out<R: Runtime>(app: &AppHandle<R>) {
    if let Some(c) = credentials::load() {
        let house = app.state::<House>();
        let (http, server) = {
            let r = house.0.lock().await;
            (r.http.clone(), r.server.clone())
        };
        if let (Some(http), Some(server)) = (http, server) {
            if let Some(base) = server.addresses().first() {
                let _ = auth::revoke(&http, base, &c).await;
            }
        }
    }
    credentials::clear();
    core_data::forget(app).await;
    restart(app, None).await;
}

/// A typed turn (card D-4). The reply arrives as events; speech plays if the person wants it.
pub async fn send_text<R: Runtime>(app: &AppHandle<R>, text: String) -> Result<(), String> {
    let text = text.trim().to_owned();
    if text.is_empty() {
        return Err("Type something first.".into());
    }
    let handle = app
        .state::<House>()
        .handle()
        .await
        .ok_or("Not connected to Home Assistant.")?;
    let (tx, rx) = mpsc::channel(32);
    if !handle.send(Request::Text { text, events: tx }).await {
        return Err("Not connected to Home Assistant.".into());
    }
    voice::follow_turn(app.clone(), rx, None);
    Ok(())
}
