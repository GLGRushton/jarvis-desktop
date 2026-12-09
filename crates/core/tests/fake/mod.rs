//! A fake Home Assistant for the core client: the Supervisor's WebSocket commands (as a
//! [`Commands`] value) and the ingress HTTP proxy (a tiny HTTP/1.1 server), sharing one set of
//! valid sessions as the real Supervisor does. Every value here is a fixed test value.

#![allow(dead_code)]

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use jarvis_assist::protocol::HaError;
use jarvis_assist::CommandError;
use jarvis_core_client::session::Commands;
use jarvis_core_client::Clock;
use serde_json::{json, Map, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

pub const SLUG: &str = "0123abcd_jarvis_core";
pub const TOKEN: &str = "TEST-INGRESS-TOKEN-NOT-REAL";

/// How the Supervisor side behaves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Normal,
    /// Home Assistant refused the sign-in.
    SignedOut,
    /// The WebSocket is down.
    Disconnected,
    /// The panel is admin-only and this person is not an admin.
    Unauthorized,
    /// The app is installed but stopped.
    Stopped,
}

#[derive(Debug)]
pub struct Sup {
    pub mode: Mode,
    /// Sessions the Supervisor would accept.
    pub valid: Vec<String>,
    pub created: usize,
    pub validated: usize,
    pub panel_lookups: usize,
}

/// One HTTP request the ingress server saw.
#[derive(Debug, Clone)]
pub struct Hit {
    pub method: String,
    pub path: String,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
    pub cookie: Option<String>,
    pub last_event_id: Option<String>,
}

#[derive(Default)]
pub struct Http {
    /// Answers by route (path after the ingress root, with its leading `/`).
    pub routes: HashMap<String, (u16, String)>,
    /// A content type other than `application/json` for a route's answer.
    pub types: HashMap<String, String>,
    /// One body per SSE connection, in order; when empty, SSE answers 503.
    pub streams: VecDeque<Vec<&'static str>>,
    pub hits: Vec<Hit>,
}

pub struct FakeHa {
    pub sup: Arc<Mutex<Sup>>,
    pub http: Arc<Mutex<Http>>,
    pub base: Url,
}

impl FakeHa {
    pub async fn start() -> Arc<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let sup = Arc::new(Mutex::new(Sup {
            mode: Mode::Normal,
            valid: Vec::new(),
            created: 0,
            validated: 0,
            panel_lookups: 0,
        }));
        let http = Arc::new(Mutex::new(Http::default()));
        let (s2, h2) = (sup.clone(), http.clone());
        tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else {
                    return;
                };
                let (s3, h3) = (s2.clone(), h2.clone());
                tokio::spawn(async move { serve(sock, s3, h3).await });
            }
        });
        Arc::new(Self {
            sup,
            http,
            base: Url::parse(&format!("http://{addr}/")).unwrap(),
        })
    }

    pub fn route(&self, route: &str, status: u16, body: &str) {
        self.http
            .lock()
            .unwrap()
            .routes
            .insert(route.into(), (status, body.into()));
    }

    /// Answer `route` with `body` of the given content type.
    pub fn typed(&self, route: &str, status: u16, kind: &str, body: &str) {
        let mut h = self.http.lock().unwrap();
        h.routes.insert(route.into(), (status, body.into()));
        h.types.insert(route.into(), kind.into());
    }

    pub fn hits(&self) -> Vec<Hit> {
        self.http.lock().unwrap().hits.clone()
    }

    pub fn mode(&self, m: Mode) {
        self.sup.lock().unwrap().mode = m;
    }

    /// The Supervisor forgets every session (a restart, or 15 minutes unused).
    pub fn expire_sessions(&self) {
        self.sup.lock().unwrap().valid.clear();
    }
}

/// The Supervisor's WebSocket commands, as Home Assistant 2026.12 answers them.
pub struct FakeCommands(pub Arc<FakeHa>);

impl Commands for FakeCommands {
    fn command<'a>(
        &'a self,
        kind: &'a str,
        payload: Map<String, Value>,
        _deadline: Duration,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, CommandError>> + Send + 'a>>
    {
        Box::pin(async move {
            let mut s = self.0.sup.lock().unwrap();
            let failed = |code: &str| {
                Err(CommandError::Failed(HaError {
                    code: code.into(),
                    message: "scripted".into(),
                }))
            };
            match s.mode {
                Mode::SignedOut => return Err(CommandError::SignedOut),
                Mode::Disconnected => return Err(CommandError::NotConnected),
                Mode::Unauthorized if kind != "get_panels" => return failed("unauthorized"),
                _ => {}
            }
            match kind {
                "get_panels" => {
                    s.panel_lookups += 1;
                    let mut panels = json!({
                        "lovelace": {"component_name": "lovelace", "config": null},
                        "other_app": {"component_name": "app", "config": {"addon": "core_mosquitto"}},
                    });
                    // Home Assistant hides an admin-only panel from a non-admin.
                    if s.mode != Mode::Unauthorized {
                        panels[SLUG] = json!({"component_name": "app", "config": {"addon": SLUG}});
                    }
                    Ok(panels)
                }
                "supervisor/ingress/info" if payload["slug"] == SLUG => Ok(json!({
                    "name": "Jarvis", "slug": SLUG, "version": "0.0.0-test",
                    "state": if s.mode == Mode::Stopped { "stopped" } else { "started" },
                    "ingress_url": format!("/api/hassio_ingress/{TOKEN}/"),
                })),
                "supervisor/ingress/session" if payload["slug"] == SLUG => {
                    s.created += 1;
                    let session = format!("TEST-SESSION-{}", s.created);
                    s.valid.push(session.clone());
                    Ok(json!({ "session": session }))
                }
                "supervisor/ingress/validate_session" => {
                    s.validated += 1;
                    if s.valid.iter().any(|v| *v == payload["session"]) {
                        Ok(Value::Null)
                    } else {
                        failed("unknown_error")
                    }
                }
                _ => failed("unknown_error"),
            }
        })
    }

    fn base(&self) -> Option<Url> {
        let mode = self.0.sup.lock().unwrap().mode;
        // As the real client: no address while not connected, signed out included.
        (mode != Mode::Disconnected && mode != Mode::SignedOut).then(|| self.0.base.clone())
    }

    fn signed_out(&self) -> bool {
        self.0.sup.lock().unwrap().mode == Mode::SignedOut
    }
}

/// A clock the test moves.
#[derive(Default)]
pub struct FakeClock(pub AtomicU64);

impl FakeClock {
    pub fn advance(&self, d: Duration) {
        self.0
            .fetch_add(u64::try_from(d.as_millis()).unwrap(), Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

async fn serve(mut sock: TcpStream, sup: Arc<Mutex<Sup>>, http: Arc<Mutex<Http>>) {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
        match sock.read(&mut chunk).await {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
    let end = buf.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let mut lines = head.lines();
    let first = lines.next().unwrap_or("");
    let method = first.split(' ').next().unwrap_or("GET").to_owned();
    let path = first.split(' ').nth(1).unwrap_or("/").to_owned();
    let header = |name: &str| {
        head.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.eq_ignore_ascii_case(name).then(|| v.trim().to_owned())
        })
    };
    let cookie = header("cookie");
    let length: usize = header("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut body = buf[end..].to_vec();
    while body.len() < length {
        match sock.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
        }
    }
    let hit = Hit {
        method,
        path: path.clone(),
        content_type: header("content-type"),
        body,
        cookie: cookie.clone(),
        last_event_id: header("last-event-id"),
    };
    http.lock().unwrap().hits.push(hit);

    let prefix = format!("/api/hassio_ingress/{TOKEN}");
    let Some(route) = path.strip_prefix(&prefix) else {
        return reply(&mut sock, 404, "text/plain", "no such path").await;
    };
    // The Supervisor: a valid `ingress_session` cookie or 401 (supervisor/api/ingress.py).
    let session = cookie
        .as_deref()
        .and_then(|c| {
            c.split(';')
                .find_map(|p| p.trim().strip_prefix("ingress_session="))
        })
        .unwrap_or("")
        .to_owned();
    if !sup.lock().unwrap().valid.contains(&session) {
        return reply(&mut sock, 401, "text/plain", "401: Unauthorized").await;
    }
    if route == "/events" {
        let body = http.lock().unwrap().streams.pop_front();
        let Some(parts) = body else {
            return reply(&mut sock, 503, "text/plain", "").await;
        };
        let _ = sock
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n")
            .await;
        for p in parts {
            let _ = sock.write_all(p.as_bytes()).await;
            let _ = sock.flush().await;
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        return;
    }
    let (answer, kind) = {
        let h = http.lock().unwrap();
        (h.routes.get(route).cloned(), h.types.get(route).cloned())
    };
    let kind = kind.unwrap_or_else(|| "application/json".into());
    match answer {
        Some((status, body)) => reply(&mut sock, status, &kind, &body).await,
        None => reply(&mut sock, 404, "text/plain", "404: Not Found").await,
    }
}

async fn reply(sock: &mut TcpStream, status: u16, kind: &str, body: &str) {
    let text = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(text.as_bytes()).await;
    let _ = sock.shutdown().await;
}
