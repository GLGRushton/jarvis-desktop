//! One signed-in WebSocket to Home Assistant.

use std::sync::Arc;

use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};
use url::Url;

use crate::protocol::{self, Incoming};
use crate::server::{websocket_url, CONNECT_TIMEOUT};
use crate::status::{classify_ws, ConnectError};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// What arrived on the socket.
#[derive(Debug)]
pub enum Received {
    Message(Incoming),
    /// The socket closed or failed. A close straight after a revoke looks the same as a dropped
    /// network, so the caller refreshes before deciding which it was.
    Closed,
}

/// A WebSocket that has passed `auth_ok`.
pub struct Connection {
    sink: SplitSink<Ws, Message>,
    stream: SplitStream<Ws>,
    next_id: u64,
    base: Url,
}

impl Connection {
    /// Open the socket at `base` and sign in with `access_token`.
    pub async fn open(
        base: &Url,
        access_token: &str,
        tls: &Arc<rustls::ClientConfig>,
    ) -> Result<Self, ConnectError> {
        tokio::time::timeout(CONNECT_TIMEOUT, Self::open_inner(base, access_token, tls))
            .await
            .map_err(|_| ConnectError::Unreachable)?
    }

    async fn open_inner(
        base: &Url,
        access_token: &str,
        tls: &Arc<rustls::ClientConfig>,
    ) -> Result<Self, ConnectError> {
        let url = websocket_url(base);
        let connector = (url.scheme() == "wss").then(|| Connector::Rustls(tls.clone()));
        let (ws, _) =
            tokio_tungstenite::connect_async_tls_with_config(url.as_str(), None, false, connector)
                .await
                .map_err(|e| classify_ws(&e))?;
        let (sink, stream) = ws.split();
        let mut conn = Self {
            sink,
            stream,
            next_id: 1,
            base: base.clone(),
        };
        match conn.recv().await {
            Received::Message(Incoming::AuthRequired) => {}
            Received::Message(_) => {
                return Err(ConnectError::Protocol("expected auth_required".into()))
            }
            Received::Closed => return Err(ConnectError::Unreachable),
        }
        conn.send_json(&json!({ "type": "auth", "access_token": access_token }))
            .await?;
        match conn.recv().await {
            Received::Message(Incoming::AuthOk) => Ok(conn),
            Received::Message(Incoming::AuthInvalid) => Err(ConnectError::SignedOut),
            // Home Assistant closes the socket after `auth_invalid`; a close here is a refusal too
            // when the message itself was lost, but treat it as a dropped network to be safe.
            Received::Message(_) => Err(ConnectError::Protocol("expected auth_ok".into())),
            Received::Closed => Err(ConnectError::Unreachable),
        }
    }

    /// The address this connection reached, for joining paths Home Assistant gives.
    pub fn base(&self) -> &Url {
        &self.base
    }

    /// A new command id.
    pub fn next_id(&mut self) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    pub async fn send_json(&mut self, v: &Value) -> Result<(), ConnectError> {
        self.sink
            .send(Message::text(v.to_string()))
            .await
            .map_err(|_| ConnectError::Unreachable)
    }

    pub async fn send_binary(&mut self, bytes: Vec<u8>) -> Result<(), ConnectError> {
        self.sink
            .send(Message::binary(bytes))
            .await
            .map_err(|_| ConnectError::Unreachable)
    }

    /// The next text message, skipping pings and binary frames.
    pub async fn recv(&mut self) -> Received {
        loop {
            match self.stream.next().await {
                Some(Ok(Message::Text(t))) => {
                    return Received::Message(protocol::parse(t.as_str()))
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return Received::Closed,
                Some(Ok(_)) => {}
            }
        }
    }

    pub async fn close(mut self) {
        let _ = self.sink.close().await;
    }
}
