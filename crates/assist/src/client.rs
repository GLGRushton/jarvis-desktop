//! The long-lived client: keeps one signed-in connection, reconnects with backoff, reports an
//! honest status, and runs turns one at a time.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::Instant;
use url::Url;

use crate::auth::TokenSource;
use crate::backoff::Backoff;
use crate::conn::{Connection, Received};
use crate::protocol::{HaError, Incoming};
use crate::server::Server;
use crate::status::{ConnectError, Status};
use crate::turn::{self, Conversation, TurnEvent, TurnOptions};

/// How often an idle connection is checked with a ping.
pub const PING_EVERY: Duration = Duration::from_secs(30);
/// A ping not answered within this means the connection is gone.
pub const PONG_WITHIN: Duration = Duration::from_secs(10);
/// The usual deadline for one WebSocket command and its result.
pub const COMMAND_TIMEOUT: Duration = Duration::from_secs(10);

/// Why a WebSocket command gave no result. Expected failures are values.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CommandError {
    /// Home Assistant refused the sign-in; nothing is sent until the person signs in again.
    #[error("signed out")]
    SignedOut,
    /// No connection right now (connecting, or waiting to retry).
    #[error("not connected to Home Assistant")]
    NotConnected,
    /// The connection dropped before the result came.
    #[error("the connection dropped")]
    Lost,
    /// No result within the deadline.
    #[error("no answer in time")]
    Timeout,
    /// Home Assistant answered with an error, such as `unauthorized` or `unknown_command`.
    #[error("Home Assistant refused the command: {0:?}")]
    Failed(HaError),
}

/// What the app asks of the client.
pub enum Request {
    /// A typed turn (card D-4).
    Text {
        text: String,
        events: mpsc::Sender<TurnEvent>,
    },
    /// A spoken turn (card D-3). Frames arrive from the moment of the press; the app closes the
    /// channel to end the speech.
    Speech {
        audio: mpsc::Receiver<Vec<i16>>,
        events: mpsc::Sender<TurnEvent>,
    },
    /// Start a new conversation on the next turn.
    NewConversation,
    /// One WebSocket command, such as `supervisor/ingress/session`. It is sent between turns
    /// (never during one) and its `result` comes back on `reply`. `payload` holds the command's
    /// fields apart from `id` and `type`.
    Command {
        kind: String,
        payload: Map<String, Value>,
        deadline: Duration,
        reply: oneshot::Sender<Result<Value, CommandError>>,
    },
}

/// The app's side of a running client.
#[derive(Clone)]
pub struct Handle {
    requests: mpsc::Sender<Request>,
    status: watch::Receiver<Status>,
    base: watch::Receiver<Option<Url>>,
}

impl Handle {
    pub async fn send(&self, r: Request) -> bool {
        self.requests.send(r).await.is_ok()
    }

    pub fn status(&self) -> watch::Receiver<Status> {
        self.status.clone()
    }

    /// The address the live connection reached (home or tunnel), or `None` while not connected.
    /// Paths Home Assistant gives, such as an ingress URL, are joined onto this.
    pub fn base(&self) -> Option<Url> {
        self.base.borrow().clone()
    }

    /// Send one WebSocket command and wait for its result. `deadline` covers the queue, a turn
    /// that may be running, and the answer.
    pub async fn command(
        &self,
        kind: &str,
        payload: Map<String, Value>,
        deadline: Duration,
    ) -> Result<Value, CommandError> {
        let (reply, answer) = oneshot::channel();
        let req = Request::Command {
            kind: kind.to_owned(),
            payload,
            deadline,
            reply,
        };
        let attempt = async {
            if !self.send(req).await {
                return Err(CommandError::NotConnected);
            }
            answer.await.unwrap_or(Err(CommandError::Lost))
        };
        tokio::time::timeout(deadline, attempt)
            .await
            .unwrap_or(Err(CommandError::Timeout))
    }
}

/// Start the client. It runs until every [`Handle`] is dropped.
pub fn spawn(
    server: Server,
    tokens: TokenSource,
    tls: Arc<rustls::ClientConfig>,
    opts: TurnOptions,
    seed: u64,
) -> Result<Handle, reqwest::Error> {
    let http = crate::server::http_client(&tls)?;
    let (req_tx, req_rx) = mpsc::channel(8);
    let (status_tx, status_rx) = watch::channel(Status::Connecting);
    let (base_tx, base_rx) = watch::channel(None);
    let client = Client {
        server,
        tokens,
        tls,
        http,
        opts,
        backoff: Backoff::standard(seed),
        conversation: Conversation::default(),
        status: status_tx,
        base: base_tx,
        requests: req_rx,
    };
    tokio::spawn(client.run());
    Ok(Handle {
        requests: req_tx,
        status: status_rx,
        base: base_rx,
    })
}

struct Client {
    server: Server,
    tokens: TokenSource,
    tls: Arc<rustls::ClientConfig>,
    http: reqwest::Client,
    opts: TurnOptions,
    backoff: Backoff,
    conversation: Conversation,
    status: watch::Sender<Status>,
    base: watch::Sender<Option<Url>>,
    requests: mpsc::Receiver<Request>,
}

enum Idle {
    Lost,
    Stop,
}

impl Client {
    async fn run(mut self) {
        loop {
            self.status.send_replace(Status::Connecting);
            match self.connect().await {
                Ok(conn) => {
                    self.backoff.reset();
                    self.base.send_replace(Some(conn.base().clone()));
                    self.status.send_replace(Status::Connected);
                    let served = self.serve(conn).await;
                    self.base.send_replace(None);
                    match served {
                        Idle::Stop => return,
                        // A close can be a revoke: drop the cached token so the next attempt
                        // refreshes, and a refused refresh then says "signed out".
                        Idle::Lost => self.tokens.invalidate(),
                    }
                }
                Err(e) => {
                    self.status.send_replace(e.status());
                    if e == ConnectError::SignedOut {
                        // Retrying a refused login changes nothing: wait for the app to sign
                        // in again (it starts a new client), but still answer turns.
                        if self.refuse_until_closed().await {
                            return;
                        }
                    }
                }
            }
            let delay = self.backoff.next_delay();
            if self.wait(delay).await {
                return;
            }
        }
    }

    /// Try each address in order; the first that signs in wins.
    async fn connect(&mut self) -> Result<Connection, ConnectError> {
        let mut worst = ConnectError::Unreachable;
        for base in self.server.addresses().to_vec() {
            let attempt = async {
                let token = self.tokens.access_token(&self.http, &base).await?;
                Connection::open(&base, &token, &self.tls).await
            };
            match attempt.await {
                Ok(conn) => return Ok(conn),
                Err(e) => worst = worst.most_informative(e),
            }
        }
        Err(worst)
    }

    /// Serve requests on a live connection, pinging while idle.
    async fn serve(&mut self, mut conn: Connection) -> Idle {
        let mut next_ping = Instant::now() + PING_EVERY;
        let mut awaiting_pong: Option<(u64, Instant)> = None;
        loop {
            let deadline = awaiting_pong.map_or(next_ping, |(_, t)| t);
            tokio::select! {
                req = self.requests.recv() => {
                    let Some(req) = req else {
                        conn.close().await;
                        return Idle::Stop;
                    };
                    let result = match req {
                        Request::NewConversation => { self.conversation.forget(); Ok(()) }
                        Request::Text { text, events } => {
                            turn::run(&mut conn, Some(text), None, &self.opts, &mut self.conversation, &events).await
                        }
                        Request::Speech { audio, events } => {
                            turn::run(&mut conn, None, Some(audio), &self.opts, &mut self.conversation, &events).await
                        }
                        Request::Command { kind, payload, deadline, reply } => {
                            command(&mut conn, &kind, payload, deadline, reply).await
                        }
                    };
                    if result.is_err() {
                        return Idle::Lost;
                    }
                    next_ping = Instant::now() + PING_EVERY;
                    awaiting_pong = None;
                }
                received = conn.recv() => match received {
                    Received::Closed => return Idle::Lost,
                    Received::Message(Incoming::Pong { id }) if awaiting_pong.is_some_and(|(p, _)| p == id) => {
                        awaiting_pong = None;
                        next_ping = Instant::now() + PING_EVERY;
                    }
                    Received::Message(_) => {}
                },
                () = tokio::time::sleep_until(deadline) => {
                    if awaiting_pong.is_some() {
                        return Idle::Lost;
                    }
                    let id = conn.next_id();
                    if conn.send_json(&json!({ "id": id, "type": "ping" })).await.is_err() {
                        return Idle::Lost;
                    }
                    awaiting_pong = Some((id, Instant::now() + PONG_WITHIN));
                }
            }
        }
    }

    /// Signed out: answer every turn with a failure until the app drops the client. Returns true
    /// when it has been dropped.
    async fn refuse_until_closed(&mut self) -> bool {
        while let Some(req) = self.requests.recv().await {
            match req {
                Request::Text { events, .. } | Request::Speech { events, .. } => {
                    let _ = events
                        .send(TurnEvent::Failed {
                            code: "signed-out".into(),
                            message: String::new(),
                        })
                        .await;
                    let _ = events.send(TurnEvent::Finished).await;
                }
                Request::Command { reply, .. } => {
                    let _ = reply.send(Err(CommandError::SignedOut));
                }
                Request::NewConversation => {}
            }
        }
        true
    }

    /// Wait out a backoff delay, failing any turn asked for meanwhile so the app never hangs.
    /// Returns true when the app has dropped the client.
    async fn wait(&mut self, delay: Duration) -> bool {
        let until = Instant::now() + delay;
        loop {
            tokio::select! {
                () = tokio::time::sleep_until(until) => return false,
                req = self.requests.recv() => match req {
                    None => return true,
                    Some(Request::Text { events, .. } | Request::Speech { events, .. }) => {
                        let _ = events.send(TurnEvent::Failed { code: "not-connected".into(), message: String::new() }).await;
                        let _ = events.send(TurnEvent::Finished).await;
                    }
                    Some(Request::NewConversation) => self.conversation.forget(),
                    Some(Request::Command { reply, .. }) => {
                        let _ = reply.send(Err(CommandError::NotConnected));
                    }
                },
            }
        }
    }
}

/// Send one command and wait for its result, ignoring anything else that arrives meanwhile.
/// Only a dropped socket is an `Err` (the connection is then lost); a refusal or a missed
/// deadline is answered on `reply` and the connection carries on.
async fn command(
    conn: &mut Connection,
    kind: &str,
    payload: Map<String, Value>,
    deadline: Duration,
    reply: oneshot::Sender<Result<Value, CommandError>>,
) -> Result<(), ConnectError> {
    let id = conn.next_id();
    let mut cmd = payload;
    cmd.insert("id".into(), json!(id));
    cmd.insert("type".into(), json!(kind));
    if conn.send_json(&Value::Object(cmd)).await.is_err() {
        let _ = reply.send(Err(CommandError::Lost));
        return Err(ConnectError::Unreachable);
    }
    let until = Instant::now() + deadline;
    loop {
        tokio::select! {
            received = conn.recv() => match received {
                Received::Closed => {
                    let _ = reply.send(Err(CommandError::Lost));
                    return Err(ConnectError::Unreachable);
                }
                Received::Message(Incoming::Result { id: rid, success, error, result }) if rid == id => {
                    let answer = if success {
                        Ok(result)
                    } else {
                        Err(CommandError::Failed(error.unwrap_or(HaError {
                            code: "unknown".into(),
                            message: String::new(),
                        })))
                    };
                    let _ = reply.send(answer);
                    return Ok(());
                }
                Received::Message(_) => {}
            },
            () = tokio::time::sleep_until(until) => {
                // A late result for this id is ignored by whoever reads next.
                let _ = reply.send(Err(CommandError::Timeout));
                return Ok(());
            }
        }
    }
}
