//! The core's invalidation stream: Server-Sent Events through ingress.
//!
//! The core sends invalidations, not data (plugin UI contract 4.4; phone research 03 section 5):
//! events such as `approvals`, `health`, `ui {plugin, surface, etag}`, `plugins_changed` and
//! `invalidate {scope}`, and a `: ping` comment every 25 seconds. Home Assistant's and the
//! Supervisor's ingress proxies both stream a response that has no `Content-Length`
//! (`hassio/ingress.py` `_handle_request`), so SSE passes through.
//!
//! Each event becomes an [`Invalidation`] `{topic, id?}`; the app refetches what it shows for
//! that topic. Every successful (re)connect first sends the topic `*` ("refetch everything"),
//! because events sent while the stream was down may be lost if the core keeps no history.

use std::sync::Arc;
use std::time::Duration;

use jarvis_assist::backoff::Backoff;
use reqwest::header::{ACCEPT, CACHE_CONTROL, COOKIE};
use serde::Serialize;
use serde_json::Value;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::client::CoreClient;
use crate::error::CoreError;

/// The stream's route on the core (phone research 03: `GET /events`).
pub const DEFAULT_ROUTE: &str = "/events";
/// Deadline for the stream's response headers.
pub const OPEN_TIMEOUT: Duration = Duration::from_secs(10);
/// With a ping every 25 s, this long with nothing at all means the stream is dead.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// The topic sent after every (re)connect: refetch everything shown.
pub const RESYNC: &str = "*";
/// How often a signed-out subscription looks again.
pub const SIGNED_OUT_RETRY: Duration = Duration::from_secs(60);
/// Longest line accepted before the stream is dropped as broken.
const MAX_LINE: usize = 64 * 1024;

/// "Something about `topic` changed; refetch it."
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Invalidation {
    pub topic: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

impl Invalidation {
    pub fn resync() -> Self {
        Self {
            topic: RESYNC.into(),
            id: None,
        }
    }

    /// From one SSE event. `invalidate {scope}` names its topic in the data; otherwise the
    /// event name is the topic. The id is the data's `id` (or a `ui` event's `plugin`).
    pub fn from_event(event: &SseEvent) -> Self {
        let data: Value = serde_json::from_str(&event.data).unwrap_or(Value::Null);
        let topic = match (event.event.as_str(), data["scope"].as_str()) {
            ("invalidate", Some(scope)) => scope.to_owned(),
            (name, _) => name.to_owned(),
        };
        let id = match &data["id"] {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => data["plugin"].as_str().map(str::to_owned),
        };
        Self { topic, id }
    }
}

/// One dispatched SSE event.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SseEvent {
    /// The `event:` field, `message` when absent.
    pub event: String,
    pub data: String,
}

/// An SSE parser (the WHATWG EventSource rules, as far as a client of one server needs).
#[derive(Debug, Default)]
pub struct Parser {
    buf: Vec<u8>,
    event: String,
    data: Vec<String>,
    /// The last `id:` seen, sent back as `Last-Event-ID` on reconnect.
    pub last_id: Option<String>,
    /// The last `retry:` seen, in ms.
    pub retry_ms: Option<u64>,
    /// The stream sent a line longer than allowed.
    pub broken: bool,
}

impl Parser {
    /// Feed bytes; returns the events they complete.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<SseEvent> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        loop {
            let Some(end) = self.buf.iter().position(|b| *b == b'\n' || *b == b'\r') else {
                if self.buf.len() > MAX_LINE {
                    self.broken = true;
                    self.buf.clear();
                }
                return out;
            };
            // A `\r` at the very end may be the first half of `\r\n`: wait for more.
            if self.buf[end] == b'\r' && end + 1 == self.buf.len() {
                return out;
            }
            let skip = if self.buf[end] == b'\r' && self.buf.get(end + 1) == Some(&b'\n') {
                2
            } else {
                1
            };
            let line: Vec<u8> = self.buf.drain(..end + skip).take(end).collect();
            let line = String::from_utf8_lossy(&line).into_owned();
            if let Some(e) = self.line(&line) {
                out.push(e);
            }
        }
    }

    fn line(&mut self, line: &str) -> Option<SseEvent> {
        if line.is_empty() {
            let had_data = !self.data.is_empty();
            let event = SseEvent {
                event: if self.event.is_empty() {
                    "message".into()
                } else {
                    std::mem::take(&mut self.event)
                },
                data: std::mem::take(&mut self.data).join("\n"),
            };
            self.event.clear();
            return had_data.then_some(event);
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);
        match field {
            "event" => self.event = value.to_owned(),
            "data" => self.data.push(value.to_owned()),
            "id" if !value.contains('\0') => self.last_id = Some(value.to_owned()),
            "retry" => {
                if let Ok(ms) = value.parse() {
                    self.retry_ms = Some(ms);
                }
            }
            _ => {}
        }
        None
    }
}

/// How the subscription retries.
#[derive(Debug, Clone)]
pub struct Options {
    pub route: String,
    pub backoff: Backoff,
    pub idle: Duration,
}

impl Options {
    pub fn standard(route: &str, seed: u64) -> Self {
        Self {
            route: route.to_owned(),
            backoff: Backoff::standard(seed),
            idle: IDLE_TIMEOUT,
        }
    }
}

/// Follow the stream until the receiver is dropped. Reconnects with backoff (reset once the
/// stream delivers something), sends `Last-Event-ID`, and replaces the session on a 401.
pub fn subscribe(
    client: Arc<CoreClient>,
    opts: Options,
) -> (mpsc::Receiver<Invalidation>, JoinHandle<()>) {
    let (tx, rx) = mpsc::channel(64);
    let task = tokio::spawn(run(client, opts, tx));
    (rx, task)
}

async fn run(client: Arc<CoreClient>, mut opts: Options, tx: mpsc::Sender<Invalidation>) {
    let mut parser = Parser::default();
    loop {
        let mut delivered = false;
        let ended = tokio::select! {
            () = tx.closed() => return,
            ended = follow(&client, &opts.route, opts.idle, &mut parser, &mut delivered, &tx) => ended,
        };
        if delivered {
            // Only a stream that delivered something resets the backoff, so a core that accepts
            // and drops at once is not hammered (design lesson 5, as for the WebSocket).
            opts.backoff.reset();
        }
        if tx.is_closed() {
            return;
        }
        let mut delay = opts.backoff.next_delay();
        if let Err(CoreError::SignedOut) = ended {
            // A new sign-in starts a new subscription; keep trying slowly meanwhile.
            delay = delay.max(SIGNED_OUT_RETRY);
        }
        if let Some(ms) = parser.retry_ms {
            delay = delay.max(Duration::from_millis(ms));
        }
        tokio::select! {
            () = tx.closed() => return,
            () = tokio::time::sleep(delay) => {}
        }
    }
}

/// One connection: open it, then pass events on until it ends.
/// The route is the app's own setting, not the window's, so it is not checked against the
/// allow-list; it still cannot leave the ingress root.
async fn follow(
    client: &CoreClient,
    route: &str,
    idle: Duration,
    parser: &mut Parser,
    delivered: &mut bool,
    tx: &mpsc::Sender<Invalidation>,
) -> Result<(), CoreError> {
    let ticket = client.session().ticket().await?;
    let url = ticket.url_for(route).ok_or(CoreError::RouteRefused)?;
    let mut req = client
        .http()
        .get(url)
        .header(COOKIE, ticket.cookie())
        .header(ACCEPT, "text/event-stream")
        .header(CACHE_CONTROL, "no-cache");
    if let Some(id) = &parser.last_id {
        req = req.header("Last-Event-ID", id.as_str());
    }
    let mut resp = tokio::time::timeout(OPEN_TIMEOUT, req.send())
        .await
        .map_err(|_| CoreError::Unreachable)?
        .map_err(|_| CoreError::Unreachable)?;
    let status = resp.status().as_u16();
    if status == 401 {
        // The session lapsed: the next attempt gets a new one.
        client.session().refused(&ticket.session).await;
        return Err(CoreError::Protocol("ingress session refused".into()));
    }
    if !(200..300).contains(&status) {
        return Err(CoreError::from_status(status));
    }
    // A fresh parser state for the new stream, keeping the last id and retry.
    *parser = Parser {
        last_id: parser.last_id.take(),
        retry_ms: parser.retry_ms,
        ..Parser::default()
    };
    if tx.send(Invalidation::resync()).await.is_err() {
        return Ok(());
    }
    loop {
        let chunk = tokio::time::timeout(idle, resp.chunk())
            .await
            .map_err(|_| CoreError::Unreachable)?
            .map_err(|_| CoreError::Unreachable)?;
        let Some(chunk) = chunk else {
            return Ok(());
        };
        *delivered = true;
        for event in parser.feed(&chunk) {
            if tx.send(Invalidation::from_event(&event)).await.is_err() {
                return Ok(());
            }
        }
        if parser.broken {
            return Err(CoreError::Protocol("line too long".into()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_split_across_chunks_and_line_endings() {
        let mut p = Parser::default();
        assert!(p
            .feed(b": ping\n\nretry: 5000\nid: 7\nevent: appro")
            .is_empty());
        let got = p.feed(b"vals\r\ndata: {\"pending\": 2,\r\ndata: \"id\": \"A1\"}\r\n\r");
        assert_eq!(got.len(), 0, "a lone CR waits for its LF");
        let got = p.feed(b"\ndata: x\n\n");
        assert_eq!(
            got,
            vec![
                SseEvent {
                    event: "approvals".into(),
                    data: "{\"pending\": 2,\n\"id\": \"A1\"}".into()
                },
                SseEvent {
                    event: "message".into(),
                    data: "x".into()
                },
            ]
        );
        assert_eq!(p.last_id.as_deref(), Some("7"));
        assert_eq!(p.retry_ms, Some(5000));
        assert_eq!(
            Invalidation::from_event(&got[0]),
            Invalidation {
                topic: "approvals".into(),
                id: Some("A1".into())
            }
        );
    }

    #[test]
    fn invalidate_names_its_scope_and_ui_names_its_plugin() {
        let e = SseEvent {
            event: "invalidate".into(),
            data: r#"{"scope":"health"}"#.into(),
        };
        assert_eq!(
            Invalidation::from_event(&e),
            Invalidation {
                topic: "health".into(),
                id: None
            }
        );
        let e = SseEvent {
            event: "ui".into(),
            data: r#"{"plugin":"shopping","surface":"tile","etag":"e1"}"#.into(),
        };
        assert_eq!(
            Invalidation::from_event(&e),
            Invalidation {
                topic: "ui".into(),
                id: Some("shopping".into())
            }
        );
        let e = SseEvent {
            event: "plugins_changed".into(),
            data: "not json".into(),
        };
        assert_eq!(Invalidation::from_event(&e).topic, "plugins_changed");
    }

    #[test]
    fn an_endless_line_breaks_the_stream() {
        let mut p = Parser::default();
        p.feed(&vec![b'a'; MAX_LINE + 1]);
        assert!(p.broken);
    }
}
