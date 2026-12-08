//! The push channel: a WebSocket of this PC's own, signed in as the person, on which Home
//! Assistant delivers the notifications sent to this device (card D-11).
//!
//! `mobile_app/push_notification_channel {webhook_id, support_confirm: true}` subscribes; each
//! notification then arrives as `{"id": <sub>, "type": "event", "event": {message, title?, data?,
//! hass_confirm_id}}`. Every one is confirmed at once with `mobile_app/push_notification_confirm`,
//! before it is looked at: Home Assistant tears a channel down when a confirmation is 10 s late,
//! so a stuck PC stops receiving and the sender gets an error instead of silence.
//!
//! The protocol loop ([`serve`]) works on JSON values over channels, so it is tested with
//! scripted messages; [`connect`] joins it to a real socket.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::Connector;
use url::Url;

/// The id of the subscription on this socket.
pub const SUBSCRIBE_ID: u64 = 1;
/// How long Home Assistant has to accept the subscription.
pub const SUBSCRIBE_WITHIN: Duration = Duration::from_secs(10);
pub const PING_EVERY: Duration = Duration::from_secs(30);
pub const PONG_WITHIN: Duration = Duration::from_secs(10);

/// JSON messages in and out of one signed-in socket.
pub struct Socket {
    pub tx: mpsc::Sender<Value>,
    pub rx: mpsc::Receiver<Value>,
}

/// Why the channel ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum End {
    /// The socket closed or stopped answering. Try again after a pause.
    Lost,
    /// Home Assistant does not know this webhook for this person (`not_found`, `unauthorized`):
    /// the device was deleted, or another person signed in. Register again.
    Unregistered,
    /// Home Assistant refused the subscription for another reason (such as `unknown_command`
    /// when `mobile_app` is not loaded).
    Refused(String),
    /// The app asked it to stop (all switches off, a new name, a new sign-in).
    Stopped,
}

pub fn subscribe(webhook_id: &str) -> Value {
    json!({
        "id": SUBSCRIBE_ID,
        "type": "mobile_app/push_notification_channel",
        "webhook_id": webhook_id,
        "support_confirm": true,
    })
}

pub fn confirm(id: u64, webhook_id: &str, confirm_id: &str) -> Value {
    json!({
        "id": id,
        "type": "mobile_app/push_notification_confirm",
        "webhook_id": webhook_id,
        "confirm_id": confirm_id,
    })
}

/// Hold the channel open: subscribe, then confirm and hand over each notification (`on_push`)
/// until the socket goes, Home Assistant refuses, or `stop` completes. `on_listening` runs once
/// the subscription is accepted.
pub async fn serve<S, L, P>(
    mut sock: Socket,
    webhook_id: &str,
    stop: S,
    on_listening: L,
    mut on_push: P,
) -> End
where
    S: Future<Output = ()>,
    L: FnOnce(),
    P: FnMut(Value),
{
    tokio::pin!(stop);
    if sock.tx.send(subscribe(webhook_id)).await.is_err() {
        return End::Lost;
    }
    let until = Instant::now() + SUBSCRIBE_WITHIN;
    loop {
        tokio::select! {
            () = &mut stop => return End::Stopped,
            () = tokio::time::sleep_until(until) => return End::Lost,
            msg = sock.rx.recv() => {
                let Some(msg) = msg else { return End::Lost };
                if msg["type"] != "result" || msg["id"].as_u64() != Some(SUBSCRIBE_ID) {
                    continue;
                }
                if msg["success"].as_bool() == Some(true) {
                    break;
                }
                let code = msg["error"]["code"].as_str().unwrap_or("unknown");
                return match code {
                    "not_found" | "unauthorized" => End::Unregistered,
                    other => End::Refused(other.to_owned()),
                };
            }
        }
    }
    on_listening();

    let mut next_id = SUBSCRIBE_ID + 1;
    let mut next_ping = Instant::now() + PING_EVERY;
    let mut awaiting_pong: Option<(u64, Instant)> = None;
    loop {
        let deadline = awaiting_pong.map_or(next_ping, |(_, t)| t);
        tokio::select! {
            () = &mut stop => return End::Stopped,
            msg = sock.rx.recv() => {
                let Some(msg) = msg else { return End::Lost };
                match msg["type"].as_str() {
                    Some("event") if msg["id"].as_u64() == Some(SUBSCRIBE_ID) => {
                        let event = msg["event"].clone();
                        if let Some(c) = event["hass_confirm_id"].as_str() {
                            let id = next_id;
                            next_id += 1;
                            if sock.tx.send(confirm(id, webhook_id, c)).await.is_err() {
                                return End::Lost;
                            }
                        }
                        on_push(event);
                    }
                    Some("pong") if awaiting_pong.is_some_and(|(p, _)| msg["id"].as_u64() == Some(p)) => {
                        awaiting_pong = None;
                        next_ping = Instant::now() + PING_EVERY;
                    }
                    _ => {}
                }
            }
            () = tokio::time::sleep_until(deadline) => {
                if awaiting_pong.is_some() {
                    return End::Lost;
                }
                let id = next_id;
                next_id += 1;
                if sock.tx.send(json!({"id": id, "type": "ping"})).await.is_err() {
                    return End::Lost;
                }
                awaiting_pong = Some((id, Instant::now() + PONG_WITHIN));
            }
        }
    }
}

/// Why the socket could not be opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectError {
    Unreachable,
    /// `auth_invalid`: the token is no good.
    SignedOut,
}

/// Stops the pump when dropped.
pub struct PumpGuard(JoinHandle<()>);

impl Drop for PumpGuard {
    fn drop(&mut self) {
        self.0.abort();
    }
}

type Stream = futures_util::stream::SplitStream<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
>;

/// The next text message as JSON; `None` when the socket closed or sent something else.
async fn next_json(stream: &mut Stream) -> Option<Value> {
    loop {
        match stream.next().await {
            Some(Ok(Message::Text(t))) => return serde_json::from_str::<Value>(t.as_str()).ok(),
            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return None,
            Some(Ok(_)) => {}
        }
    }
}

/// Open a WebSocket to `base`, sign in with `token`, and pump JSON both ways.
pub async fn connect(
    base: &Url,
    token: &str,
    tls: &Arc<rustls::ClientConfig>,
) -> Result<(Socket, PumpGuard), ConnectError> {
    let attempt = async {
        let url = jarvis_assist::server::websocket_url(base);
        let connector = (url.scheme() == "wss").then(|| Connector::Rustls(tls.clone()));
        let (ws, _) =
            tokio_tungstenite::connect_async_tls_with_config(url.as_str(), None, false, connector)
                .await
                .map_err(|_| ConnectError::Unreachable)?;
        let (mut sink, mut stream) = ws.split();
        if next_json(&mut stream).await.map(|v| v["type"].clone()) != Some(json!("auth_required")) {
            return Err(ConnectError::Unreachable);
        }
        let auth = json!({"type": "auth", "access_token": token}).to_string();
        sink.send(Message::text(auth))
            .await
            .map_err(|_| ConnectError::Unreachable)?;
        match next_json(&mut stream).await.map(|v| v["type"].clone()) {
            Some(t) if t == "auth_ok" => {}
            Some(t) if t == "auth_invalid" => return Err(ConnectError::SignedOut),
            _ => return Err(ConnectError::Unreachable),
        }
        Ok((sink, stream))
    };
    let (mut sink, mut stream) =
        tokio::time::timeout(jarvis_assist::server::CONNECT_TIMEOUT, attempt)
            .await
            .map_err(|_| ConnectError::Unreachable)??;

    let (in_tx, in_rx) = mpsc::channel::<Value>(32);
    let (out_tx, mut out_rx) = mpsc::channel::<Value>(32);
    let pump = tokio::spawn(async move {
        loop {
            tokio::select! {
                out = out_rx.recv() => {
                    let Some(v) = out else { break };
                    if sink.send(Message::text(v.to_string())).await.is_err() {
                        break;
                    }
                }
                got = stream.next() => match got {
                    Some(Ok(Message::Text(t))) => {
                        if let Ok(v) = serde_json::from_str::<Value>(t.as_str()) {
                            if in_tx.send(v).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => {}
                },
            }
        }
        let _ = sink.close().await;
    });
    Ok((
        Socket {
            tx: out_tx,
            rx: in_rx,
        },
        PumpGuard(pump),
    ))
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc as StdArc, Mutex};

    use super::*;

    const HOOK: &str = "testwebhook0000";

    /// The test's side of a socket: what the app sent, and a way to script Home Assistant.
    struct Fake {
        from_app: mpsc::Receiver<Value>,
        to_app: mpsc::Sender<Value>,
    }

    fn pair() -> (Socket, Fake) {
        let (a_tx, a_rx) = mpsc::channel(32);
        let (b_tx, b_rx) = mpsc::channel(32);
        (
            Socket { tx: a_tx, rx: b_rx },
            Fake {
                from_app: a_rx,
                to_app: b_tx,
            },
        )
    }

    async fn ok(f: &mut Fake) -> Option<()> {
        let sub = f.from_app.recv().await?;
        assert_eq!(sub, subscribe(HOOK));
        f.to_app
            .send(json!({"id": 1, "type": "result", "success": true, "result": null}))
            .await
            .ok()
    }

    fn push(confirm_id: &str, data: Value) -> Value {
        json!({"id": 1, "type": "event", "event": {
            "message": "jarvis_desk", "data": data, "hass_confirm_id": confirm_id}})
    }

    #[tokio::test(start_paused = true)]
    async fn each_notification_is_confirmed_before_it_is_handled() {
        let (sock, mut f) = pair();
        let seen: StdArc<Mutex<Vec<Value>>> = StdArc::default();
        let listening = StdArc::new(Mutex::new(false));
        let (s2, l2) = (seen.clone(), listening.clone());
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            serve(
                sock,
                HOOK,
                async {
                    let _ = stop_rx.await;
                },
                move || {
                    if let Ok(mut l) = l2.lock() {
                        *l = true;
                    }
                },
                move |e| {
                    if let Ok(mut s) = s2.lock() {
                        s.push(e);
                    }
                },
            )
            .await
        });
        assert!(ok(&mut f).await.is_some());
        // A stray message and a result for another id change nothing.
        let _ = f
            .to_app
            .send(json!({"type": "event", "id": 9, "event": {}}))
            .await;
        let _ = f
            .to_app
            .send(push(
                "c1",
                json!({"jarvis_desk": 1, "id": "a", "action": "pc.lock"}),
            ))
            .await;
        let conf = f.from_app.recv().await;
        assert_eq!(conf, Some(confirm(2, HOOK, "c1")));
        let _ = f.to_app.send(push("c2", json!({}))).await;
        assert_eq!(f.from_app.recv().await, Some(confirm(3, HOOK, "c2")));
        tokio::task::yield_now().await;
        let _ = stop_tx.send(());
        assert_eq!(task.await.ok(), Some(End::Stopped));
        assert!(listening.lock().map(|l| *l).unwrap_or(false));
        let seen = seen.lock().map(|s| s.clone()).unwrap_or_default();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0]["data"]["action"], "pc.lock");
    }

    async fn subscribe_answer(answer: Value) -> End {
        let (sock, mut f) = pair();
        let task =
            tokio::spawn(
                async move { serve(sock, HOOK, std::future::pending(), || {}, |_| {}).await },
            );
        let _ = f.from_app.recv().await;
        let _ = f.to_app.send(answer).await;
        task.await.unwrap_or(End::Lost)
    }

    #[tokio::test(start_paused = true)]
    async fn an_unknown_or_foreign_webhook_means_register_again() {
        for code in ["not_found", "unauthorized"] {
            let end = subscribe_answer(json!({"id": 1, "type": "result", "success": false,
                "error": {"code": code, "message": "x"}}))
            .await;
            assert_eq!(end, End::Unregistered);
        }
        let end = subscribe_answer(json!({"id": 1, "type": "result", "success": false,
            "error": {"code": "unknown_command", "message": "x"}}))
        .await;
        assert_eq!(end, End::Refused("unknown_command".into()));
    }

    #[tokio::test(start_paused = true)]
    async fn no_answer_to_the_subscription_or_a_ping_is_a_lost_channel() {
        let (sock, mut f) = pair();
        let task =
            tokio::spawn(
                async move { serve(sock, HOOK, std::future::pending(), || {}, |_| {}).await },
            );
        let _ = f.from_app.recv().await;
        assert_eq!(task.await.ok(), Some(End::Lost));

        let (sock, mut f) = pair();
        let task =
            tokio::spawn(
                async move { serve(sock, HOOK, std::future::pending(), || {}, |_| {}).await },
            );
        assert!(ok(&mut f).await.is_some());
        // First ping answered, second not.
        let ping = f.from_app.recv().await.unwrap_or_default();
        assert_eq!(ping["type"], "ping");
        let _ = f
            .to_app
            .send(json!({"id": ping["id"], "type": "pong"}))
            .await;
        let ping = f.from_app.recv().await.unwrap_or_default();
        assert_eq!(ping["type"], "ping");
        assert_eq!(task.await.ok(), Some(End::Lost));
    }

    #[tokio::test(start_paused = true)]
    async fn a_closed_socket_ends_the_channel() {
        let (sock, mut f) = pair();
        let task =
            tokio::spawn(
                async move { serve(sock, HOOK, std::future::pending(), || {}, |_| {}).await },
            );
        assert!(ok(&mut f).await.is_some());
        drop(f);
        assert_eq!(task.await.ok(), Some(End::Lost));
    }

    /// The real socket against a fake Home Assistant on loopback: sign-in, subscription, one
    /// pushed notification and its confirmation.
    #[tokio::test]
    async fn connect_signs_in_and_pumps_json() -> Result<(), String> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        let server = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.ok()?;
            let ws = tokio_tungstenite::accept_async(tcp).await.ok()?;
            let (mut sink, mut stream) = ws.split();
            let mut text = async move |v: Value| sink.send(Message::text(v.to_string())).await.ok();
            text(json!({"type": "auth_required"})).await?;
            let auth = stream.next().await?.ok()?;
            let auth: Value = serde_json::from_str(auth.to_text().ok()?).ok()?;
            if auth["access_token"] != "test-token-not-real" {
                text(json!({"type": "auth_invalid"})).await?;
                return None;
            }
            text(json!({"type": "auth_ok"})).await?;
            let sub: Value =
                serde_json::from_str(stream.next().await?.ok()?.to_text().ok()?).ok()?;
            text(json!({"id": sub["id"], "type": "result", "success": true, "result": null}))
                .await?;
            text(push(
                "c9",
                json!({"jarvis_desk": 1, "id": "z", "action": "media.next"}),
            ))
            .await?;
            let conf: Value =
                serde_json::from_str(stream.next().await?.ok()?.to_text().ok()?).ok()?;
            Some(conf)
        });
        let base: Url = format!("http://{addr}/")
            .parse()
            .map_err(|e: url::ParseError| e.to_string())?;
        let tls = jarvis_assist::server::tls_config(None).map_err(|e| e.to_string())?;
        let (sock, _guard) = connect(&base, "test-token-not-real", &tls)
            .await
            .map_err(|e| format!("{e:?}"))?;
        let got: StdArc<Mutex<Vec<Value>>> = StdArc::default();
        let g = got.clone();
        let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
        let mut done_tx = Some(done_tx);
        let end = serve(
            sock,
            HOOK,
            async {
                let _ = done_rx.await;
            },
            || {},
            move |e| {
                if let Ok(mut v) = g.lock() {
                    v.push(e);
                }
                if let Some(t) = done_tx.take() {
                    let _ = t.send(());
                }
            },
        )
        .await;
        assert_eq!(end, End::Stopped);
        let conf = server.await.map_err(|e| e.to_string())?;
        assert_eq!(conf, Some(confirm(2, HOOK, "c9")));
        assert_eq!(got.lock().map(|v| v.len()).unwrap_or(0), 1);
        Ok(())
    }

    #[tokio::test]
    async fn a_refused_token_is_signed_out() -> Result<(), String> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.ok()?;
            let ws = tokio_tungstenite::accept_async(tcp).await.ok()?;
            let (mut sink, mut stream) = ws.split();
            sink.send(Message::text(json!({"type": "auth_required"}).to_string()))
                .await
                .ok()?;
            let _ = stream.next().await;
            sink.send(Message::text(json!({"type": "auth_invalid"}).to_string()))
                .await
                .ok()
        });
        let base: Url = format!("http://{addr}/")
            .parse()
            .map_err(|e: url::ParseError| e.to_string())?;
        let tls = jarvis_assist::server::tls_config(None).map_err(|e| e.to_string())?;
        let r = connect(&base, "test-token-wrong", &tls).await.map(|_| ());
        assert_eq!(r, Err(ConnectError::SignedOut));
        Ok(())
    }
}
