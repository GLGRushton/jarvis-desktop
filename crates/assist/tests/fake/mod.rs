//! A scripted fake Home Assistant: the WebSocket API's auth handshake and
//! `assist_pipeline/run`, plus `/auth/token`. Every token here is a fixed test value.

#![allow(dead_code)]

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;

pub const GOOD_TOKEN: &str = "TEST-ACCESS-TOKEN-NOT-REAL";
pub const REFRESHED_TOKEN: &str = "TEST-REFRESHED-TOKEN-NOT-REAL";
/// The app slug the fake Supervisor knows, and its ingress path (as `supervisor/ingress/info`
/// gives it in Home Assistant 2026.12: `/api/hassio_ingress/<token>/`).
pub const CORE_SLUG: &str = "0123abcd_jarvis_core";
pub const INGRESS_URL: &str = "/api/hassio_ingress/TEST-INGRESS-TOKEN-NOT-REAL/";

/// How the fake answers a run.
#[derive(Clone, Debug)]
pub enum Run {
    /// A normal turn that replies with this text.
    Reply(&'static str),
    /// A stage fails: `error` then `run-end`.
    StageError(&'static str),
    /// The run times out: `run-end`, then `error`.
    LateTimeout,
    /// Validation fails: a failed result and no events.
    NotFound,
    /// Close the socket as soon as the run starts.
    DropMidTurn,
    /// Accept audio but never detect speech or end the run on its own.
    NeverHear,
}

#[derive(Clone, Debug)]
pub struct Script {
    /// Answer the WebSocket upgrade with 403, as the tunnel's WAF does without a certificate.
    pub refuse_upgrade: bool,
    /// What `/auth/token` answers: `Some(token)` gives it, `None` is `400 invalid_grant`.
    pub refresh: Option<&'static str>,
    pub run: Run,
    /// Tell the client that speech can stream early.
    pub stream_response: bool,
    /// The signed-in person may open the app's ingress panel (false: an admin-only panel and a
    /// non-admin person, which Home Assistant answers with `unauthorized`).
    pub ingress_allowed: bool,
}

impl Default for Script {
    fn default() -> Self {
        Self {
            refuse_upgrade: false,
            refresh: Some(REFRESHED_TOKEN),
            run: Run::Reply("Certainly."),
            stream_response: false,
            ingress_allowed: true,
        }
    }
}

/// Everything the fake saw.
#[derive(Default, Debug)]
pub struct Seen {
    pub tokens: Vec<String>,
    pub commands: Vec<Value>,
    pub frames: Vec<Vec<u8>>,
    pub connections: usize,
    pub refreshes: Vec<Vec<(String, String)>>,
    /// Ingress sessions handed out and still valid.
    pub sessions: Vec<String>,
}

pub struct FakeHa {
    pub addr: SocketAddr,
    pub seen: Arc<Mutex<Seen>>,
    pub script: Arc<Mutex<Script>>,
}

impl FakeHa {
    pub async fn start(script: Script) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(Seen::default()));
        let script = Arc::new(Mutex::new(script));
        let (s2, sc2) = (seen.clone(), script.clone());
        tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else {
                    return;
                };
                let (s3, sc3) = (s2.clone(), sc2.clone());
                tokio::spawn(async move { serve(sock, s3, sc3).await });
            }
        });
        Self { addr, seen, script }
    }

    pub fn url(&self) -> String {
        format!("http://{}", self.addr)
    }

    pub fn seen(&self) -> std::sync::MutexGuard<'_, Seen> {
        self.seen.lock().unwrap()
    }
}

async fn serve(sock: TcpStream, seen: Arc<Mutex<Seen>>, script: Arc<Mutex<Script>>) {
    let mut peek = [0u8; 32];
    let n = sock.peek(&mut peek).await.unwrap_or(0);
    let head = String::from_utf8_lossy(&peek[..n]).to_string();
    if head.starts_with("POST /auth/token") {
        token_endpoint(sock, seen, script).await;
    } else {
        websocket(sock, seen, script).await;
    }
}

async fn token_endpoint(mut sock: TcpStream, seen: Arc<Mutex<Seen>>, script: Arc<Mutex<Script>>) {
    let mut buf = vec![0u8; 8192];
    let mut got = 0;
    // Read until the body named by Content-Length has arrived.
    loop {
        let n = sock.read(&mut buf[got..]).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        got += n;
        let text = String::from_utf8_lossy(&buf[..got]).to_string();
        if let Some(end) = text.find("\r\n\r\n") {
            let len = text
                .lines()
                .find_map(|l| {
                    l.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                })
                .unwrap_or(0);
            if got >= end + 4 + len {
                let body = &text[end + 4..end + 4 + len];
                let form: Vec<(String, String)> = url::form_urlencoded::parse(body.as_bytes())
                    .into_owned()
                    .collect();
                seen.lock().unwrap().refreshes.push(form);
                break;
            }
        }
    }
    let answer = script.lock().unwrap().refresh;
    let (status, body) = match answer {
        Some(t) => (
            "200 OK",
            json!({"access_token": t, "expires_in": 1800, "token_type": "Bearer"}).to_string(),
        ),
        None => (
            "400 Bad Request",
            json!({"error": "invalid_grant"}).to_string(),
        ),
    };
    let reply = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(reply.as_bytes()).await;
}

async fn websocket(sock: TcpStream, seen: Arc<Mutex<Seen>>, script: Arc<Mutex<Script>>) {
    let refuse = script.lock().unwrap().refuse_upgrade;
    let callback = move |_req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        if refuse {
            let mut e = ErrorResponse::new(Some("certificate required".into()));
            *e.status_mut() = StatusCode::FORBIDDEN;
            return Err(e);
        }
        Ok(resp)
    };
    let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(sock, callback).await else {
        return;
    };
    seen.lock().unwrap().connections += 1;
    let _ = ws
        .send(text(
            json!({"type": "auth_required", "ha_version": "2026.12.0"}),
        ))
        .await;
    let Some(Ok(Message::Text(t))) = ws.next().await else {
        return;
    };
    let auth: Value = serde_json::from_str(t.as_str()).unwrap();
    let token = auth["access_token"].as_str().unwrap_or_default().to_owned();
    seen.lock().unwrap().tokens.push(token.clone());
    if token != GOOD_TOKEN && token != REFRESHED_TOKEN {
        let _ = ws
            .send(text(
                json!({"type": "auth_invalid", "message": "Invalid access token or password"}),
            ))
            .await;
        let _ = ws.close(None).await;
        return;
    }
    let _ = ws
        .send(text(json!({"type": "auth_ok", "ha_version": "2026.12.0"})))
        .await;
    let mut conv = 0u32;
    while let Some(Ok(msg)) = ws.next().await {
        let Message::Text(t) = msg else { continue };
        let cmd: Value = serde_json::from_str(t.as_str()).unwrap();
        seen.lock().unwrap().commands.push(cmd.clone());
        let id = cmd["id"].as_u64().unwrap();
        match cmd["type"].as_str() {
            Some("ping") => {
                let _ = ws.send(text(json!({"id": id, "type": "pong"}))).await;
            }
            Some(kind) if kind.starts_with("supervisor/") || kind == "get_panels" => {
                let allowed = script.lock().unwrap().ingress_allowed;
                if let Some(reply) = supervisor(kind, &cmd, id, allowed, &seen) {
                    let _ = ws.send(text(reply)).await;
                }
            }
            Some("assist_pipeline/run") => {
                conv += 1;
                let s = script.lock().unwrap().clone();
                if !run(&mut ws, &cmd, id, &s, &seen, conv).await {
                    return;
                }
            }
            _ => {}
        }
    }
}

type Ws = tokio_tungstenite::WebSocketStream<TcpStream>;

/// The Supervisor commands of Home Assistant 2026.12 (`components/hassio/websocket_api.py`),
/// plus `get_panels` (`components/frontend/__init__.py`). `supervisor/never` never answers.
fn supervisor(
    kind: &str,
    cmd: &Value,
    id: u64,
    allowed: bool,
    seen: &Arc<Mutex<Seen>>,
) -> Option<Value> {
    let ok = |result: Value| json!({"id": id, "type": "result", "success": true, "result": result});
    let err = |code: &str, message: &str| json!({"id": id, "type": "result", "success": false, "error": {"code": code, "message": message}});
    let known = cmd["slug"] == CORE_SLUG;
    Some(match kind {
        "get_panels" => ok(json!({
            "lovelace": {"component_name": "lovelace", "config": null, "url_path": "lovelace"},
            CORE_SLUG: {"component_name": "app", "config": {"addon": CORE_SLUG}, "url_path": CORE_SLUG,
                "title": "Jarvis", "require_admin": !allowed},
        })),
        "supervisor/ingress/info" | "supervisor/ingress/session" if !allowed => {
            err("unauthorized", "Unauthorized")
        }
        "supervisor/ingress/info" | "supervisor/ingress/session" if !known => {
            err("unknown_error", "App is not installed")
        }
        "supervisor/ingress/info" => ok(json!({
            "name": "Jarvis", "slug": CORE_SLUG, "version": "0.0.0-test",
            "state": "started", "ingress_url": INGRESS_URL,
        })),
        "supervisor/ingress/session" => {
            let mut s = seen.lock().unwrap();
            let session = format!("TEST-INGRESS-SESSION-{}-NOT-REAL", s.sessions.len() + 1);
            s.sessions.push(session.clone());
            ok(json!({"session": session}))
        }
        "supervisor/ingress/validate_session" => {
            let valid = seen
                .lock()
                .unwrap()
                .sessions
                .iter()
                .any(|s| *s == cmd["session"]);
            if valid {
                ok(Value::Null)
            } else {
                err("unknown_error", "Ingress session is not valid")
            }
        }
        "supervisor/never" => return None,
        _ => err("unknown_command", "Unknown command."),
    })
}

fn text(v: Value) -> Message {
    Message::text(v.to_string())
}

fn event(id: u64, kind: &str, data: Value) -> Message {
    text(
        json!({"id": id, "type": "event", "event": {"type": kind, "data": data, "timestamp": "2026-12-08T00:00:00+00:00"}}),
    )
}

/// Play one run. Returns false when the socket should close.
async fn run(
    ws: &mut Ws,
    cmd: &Value,
    id: u64,
    s: &Script,
    seen: &Arc<Mutex<Seen>>,
    n: u32,
) -> bool {
    if let Run::NotFound = s.run {
        let _ = ws
            .send(text(json!({"id": id, "type": "result", "success": false, "error": {"code": "pipeline-not-found", "message": "Pipeline not found"}})))
            .await;
        return true;
    }
    let speech = cmd["start_stage"] == "stt";
    let tts = cmd["end_stage"] == "tts";
    let conv = cmd["conversation_id"]
        .as_str()
        .map_or_else(|| format!("CONV{n}"), str::to_owned);
    let _ = ws
        .send(text(
            json!({"id": id, "type": "result", "success": true, "result": null}),
        ))
        .await;
    let mut start = json!({"pipeline": "p1", "language": "en", "conversation_id": conv,
        "runner_data": {"stt_binary_handler_id": if speech { json!(1) } else { Value::Null }, "timeout": 60}});
    if tts {
        start["tts_output"] = json!({"token": "t.mp3", "url": "/api/tts_proxy/t.mp3", "mime_type": "audio/mpeg", "stream_response": s.stream_response});
    }
    let _ = ws.send(event(id, "run-start", start)).await;
    if let Run::DropMidTurn = s.run {
        let _ = ws.close(None).await;
        return false;
    }
    if speech {
        let _ = ws.send(event(id, "stt-start", json!({}))).await;
        let mut frames = 0;
        while let Some(Ok(msg)) = ws.next().await {
            match msg {
                Message::Binary(b) => {
                    let ended = b.len() == 1;
                    seen.lock().unwrap().frames.push(b.to_vec());
                    if ended {
                        break;
                    }
                    frames += 1;
                    if frames == 2 && !matches!(s.run, Run::NeverHear) {
                        let _ = ws
                            .send(event(id, "stt-vad-start", json!({"timestamp": 40})))
                            .await;
                    }
                }
                Message::Text(t) => seen
                    .lock()
                    .unwrap()
                    .commands
                    .push(serde_json::from_str(t.as_str()).unwrap()),
                _ => {}
            }
        }
        let _ = ws
            .send(event(
                id,
                "stt-end",
                json!({"stt_output": {"text": "synthetic words"}}),
            ))
            .await;
    }
    match s.run {
        Run::StageError(code) => {
            let _ = ws
                .send(event(
                    id,
                    "error",
                    json!({"code": code, "message": "scripted"}),
                ))
                .await;
            let _ = ws.send(event(id, "run-end", Value::Null)).await;
            return true;
        }
        Run::LateTimeout => {
            let _ = ws.send(event(id, "run-end", Value::Null)).await;
            let _ = ws
                .send(event(
                    id,
                    "error",
                    json!({"code": "timeout", "message": "Timeout running pipeline"}),
                ))
                .await;
            return true;
        }
        _ => {}
    }
    let reply = if let Run::Reply(r) = s.run {
        r
    } else {
        "Heard."
    };
    let _ = ws.send(event(id, "intent-start", json!({}))).await;
    if s.stream_response && tts {
        let _ = ws
            .send(event(
                id,
                "intent-progress",
                json!({"tts_start_streaming": true}),
            ))
            .await;
    }
    let _ = ws
        .send(event(
            id,
            "intent-end",
            json!({"processed_locally": false, "intent_output": {
            "response": {"speech": {"plain": {"speech": reply, "extra_data": null}}},
            "conversation_id": conv, "continue_conversation": false}}),
        ))
        .await;
    if tts {
        let _ = ws.send(event(id, "tts-start", json!({}))).await;
        let _ = ws
            .send(event(
                id,
                "tts-end",
                json!({"tts_output": {"url": "/api/tts_proxy/t.mp3"}}),
            ))
            .await;
    }
    let _ = ws.send(event(id, "run-end", Value::Null)).await;
    true
}
