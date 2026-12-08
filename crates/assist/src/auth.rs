//! Signing in to Home Assistant as the person (spike D-0, section 2.6).
//!
//! OAuth with a loopback redirect and PKCE: the app listens on `127.0.0.1:<random port>`, the
//! person signs in on Home Assistant's own page in their browser, and the app keeps the refresh
//! token and the client id together. A long-lived token is the fallback for a PC with no usable
//! browser.

use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::time::Instant;
use url::Url;

use crate::server::HTTP_TIMEOUT;
use crate::status::ConnectError;

/// How long the person has to finish signing in in the browser.
pub const SIGN_IN_WINDOW: Duration = Duration::from_secs(300);
/// Refresh the access token when less than this is left of it.
const REFRESH_MARGIN: Duration = Duration::from_secs(60);

/// What is kept in Windows Credential Manager. Never written to a file or a log.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Credential {
    /// From the browser sign-in. A refresh must repeat the client id exactly, port included.
    OAuth {
        client_id: String,
        refresh_token: String,
    },
    /// Made by the person on their Home Assistant profile page and pasted in.
    LongLived { token: String },
}

impl std::fmt::Debug for Credential {
    // Never print a token, even in a debug log.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::OAuth { .. } => f.write_str("Credential::OAuth(..)"),
            Self::LongLived { .. } => f.write_str("Credential::LongLived(..)"),
        }
    }
}

/// Why a sign-in did not finish.
#[derive(Debug, thiserror::Error)]
pub enum SignInError {
    #[error("the browser sign-in was not finished in time")]
    TimedOut,
    #[error("the sign-in answer did not match the request")]
    StateMismatch,
    #[error("Home Assistant refused the sign-in")]
    Refused,
    #[error("could not reach Home Assistant")]
    Unreachable,
    #[error("could not listen for the browser: {0}")]
    Listener(std::io::Error),
    #[error("no randomness available")]
    NoRandomness,
}

/// A browser sign-in that has been started: open [`PendingSignIn::authorize_url`] in the
/// browser, then await [`PendingSignIn::finish`].
pub struct PendingSignIn {
    listener: TcpListener,
    authorize_url: Url,
    base: Url,
    client_id: String,
    redirect_uri: String,
    state: String,
    verifier: String,
}

impl PendingSignIn {
    /// Bind the loopback listener and build the authorize URL for the Home Assistant at `base`.
    /// An IP literal, not `localhost`, which can resolve to `::1` first on Windows.
    pub async fn start(base: &Url) -> Result<Self, SignInError> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(SignInError::Listener)?;
        let port = listener.local_addr().map_err(SignInError::Listener)?.port();
        let origin = format!("http://127.0.0.1:{port}");
        let client_id = format!("{origin}/");
        let redirect_uri = format!("{origin}/callback");
        let state = random_token(16)?;
        let verifier = random_token(32)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let mut authorize_url = base
            .join("/auth/authorize")
            .map_err(|_| SignInError::Unreachable)?;
        authorize_url
            .query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &client_id)
            .append_pair("redirect_uri", &redirect_uri)
            .append_pair("state", &state)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        Ok(Self {
            listener,
            authorize_url,
            base: base.clone(),
            client_id,
            redirect_uri,
            state,
            verifier,
        })
    }

    pub fn authorize_url(&self) -> &Url {
        &self.authorize_url
    }

    /// Wait for the browser to come back, then swap the code for tokens.
    pub async fn finish(
        self,
        http: &reqwest::Client,
    ) -> Result<(Credential, AccessToken), SignInError> {
        let code = tokio::time::timeout(SIGN_IN_WINDOW, self.wait_for_code())
            .await
            .map_err(|_| SignInError::TimedOut)??;
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("client_id", self.client_id.as_str()),
            ("code_verifier", self.verifier.as_str()),
        ];
        let tokens = post_token(http, &self.base, &form)
            .await
            .map_err(|e| match e {
                ConnectError::SignedOut => SignInError::Refused,
                _ => SignInError::Unreachable,
            })?;
        let refresh_token = tokens.refresh_token.ok_or(SignInError::Refused)?;
        let credential = Credential::OAuth {
            client_id: self.client_id,
            refresh_token,
        };
        Ok((
            credential,
            AccessToken::new(tokens.access_token, tokens.expires_in),
        ))
    }

    async fn wait_for_code(&self) -> Result<String, SignInError> {
        loop {
            let (mut sock, _) = self
                .listener
                .accept()
                .await
                .map_err(SignInError::Listener)?;
            let mut buf = vec![0u8; 8192];
            let n = tokio::time::timeout(HTTP_TIMEOUT, sock.read(&mut buf))
                .await
                .map_err(|_| SignInError::TimedOut)?
                .map_err(SignInError::Listener)?;
            let head = String::from_utf8_lossy(&buf[..n]);
            let outcome = parse_callback(&head, &self.redirect_uri, &self.state);
            let (status, body) = match &outcome {
                Callback::Code(_) => (
                    "200 OK",
                    "Signed in to Jarvis Desk. You can close this tab.",
                ),
                Callback::StateMismatch => (
                    "400 Bad Request",
                    "This sign-in did not match. Start again from Jarvis Desk.",
                ),
                Callback::Other => ("404 Not Found", "Not found."),
            };
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            // The browser may already have gone; the code still counts.
            let _ = sock.write_all(reply.as_bytes()).await;
            match outcome {
                Callback::Code(code) => return Ok(code),
                Callback::StateMismatch => return Err(SignInError::StateMismatch),
                // A favicon request or a stray visit: keep waiting.
                Callback::Other => {}
            }
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Callback {
    Code(String),
    StateMismatch,
    Other,
}

fn parse_callback(head: &str, redirect_uri: &str, state: &str) -> Callback {
    let mut words = head.split_whitespace();
    if words.next() != Some("GET") {
        return Callback::Other;
    }
    let Some(target) = words.next() else {
        return Callback::Other;
    };
    let Ok(expected) = Url::parse(redirect_uri) else {
        return Callback::Other;
    };
    let Ok(url) = expected.join(target) else {
        return Callback::Other;
    };
    if url.path() != expected.path() {
        return Callback::Other;
    }
    let get = |k: &str| {
        url.query_pairs()
            .find(|(key, _)| key == k)
            .map(|(_, v)| v.into_owned())
    };
    match (get("code"), get("state")) {
        (Some(code), Some(s)) if s == state => Callback::Code(code),
        (Some(_), _) => Callback::StateMismatch,
        _ => Callback::Other,
    }
}

/// An access token held in memory only, with when it runs out.
#[derive(Clone)]
pub struct AccessToken {
    value: String,
    expires_at: Option<Instant>,
}

impl AccessToken {
    fn new(value: String, expires_in: Option<u64>) -> Self {
        Self {
            value,
            expires_at: expires_in.map(|s| Instant::now() + Duration::from_secs(s)),
        }
    }

    fn fresh(&self) -> bool {
        self.expires_at
            .is_none_or(|t| Instant::now() + REFRESH_MARGIN < t)
    }

    pub fn value(&self) -> &str {
        &self.value
    }
}

/// Gives a usable access token for a credential, refreshing it when it is close to running out.
pub struct TokenSource {
    credential: Credential,
    cached: Option<AccessToken>,
}

impl TokenSource {
    pub fn new(credential: Credential) -> Self {
        Self {
            credential,
            cached: None,
        }
    }

    /// Keep an access token the sign-in already gave, so the first connection needs no refresh.
    pub fn with_access_token(credential: Credential, token: AccessToken) -> Self {
        Self {
            credential,
            cached: Some(token),
        }
    }

    pub fn credential(&self) -> &Credential {
        &self.credential
    }

    /// A token to sign in on a new WebSocket. `invalid_grant` is [`ConnectError::SignedOut`],
    /// never "unreachable".
    pub async fn access_token(
        &mut self,
        http: &reqwest::Client,
        base: &Url,
    ) -> Result<String, ConnectError> {
        match &self.credential {
            Credential::LongLived { token } => Ok(token.clone()),
            Credential::OAuth {
                client_id,
                refresh_token,
            } => {
                if let Some(t) = self.cached.as_ref().filter(|t| t.fresh()) {
                    return Ok(t.value.clone());
                }
                let form = [
                    ("grant_type", "refresh_token"),
                    ("refresh_token", refresh_token.as_str()),
                    ("client_id", client_id.as_str()),
                ];
                let tokens = post_token(http, base, &form).await?;
                let token = AccessToken::new(tokens.access_token, tokens.expires_in);
                let value = token.value.clone();
                self.cached = Some(token);
                Ok(value)
            }
        }
    }

    /// Forget the cached access token, for example after the socket was closed by a revoke.
    pub fn invalidate(&mut self) {
        self.cached = None;
    }
}

/// Revoke a refresh token on sign-out. Best effort: the person can also delete it on their
/// profile page.
pub async fn revoke(
    http: &reqwest::Client,
    base: &Url,
    credential: &Credential,
) -> Result<(), ConnectError> {
    let Credential::OAuth { refresh_token, .. } = credential else {
        return Ok(());
    };
    let url = base
        .join("/auth/revoke")
        .map_err(|_| ConnectError::Unreachable)?;
    http.post(url)
        .form(&[("token", refresh_token.as_str())])
        .timeout(HTTP_TIMEOUT)
        .send()
        .await
        .map_err(|_| ConnectError::Unreachable)?;
    Ok(())
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
}

async fn post_token(
    http: &reqwest::Client,
    base: &Url,
    form: &[(&str, &str)],
) -> Result<TokenReply, ConnectError> {
    let url = base
        .join("/auth/token")
        .map_err(|_| ConnectError::Unreachable)?;
    let resp = http
        .post(url)
        .form(form)
        .timeout(HTTP_TIMEOUT)
        .send()
        .await
        .map_err(|e| classify_http(&e))?;
    let status = resp.status().as_u16();
    match status {
        200 => resp
            .json::<TokenReply>()
            .await
            .map_err(|_| ConnectError::Protocol("token reply".into())),
        // Home Assistant answers a revoked or expired refresh token, or a wrong client id, with 400.
        400 | 401 => Err(ConnectError::SignedOut),
        403 => Err(ConnectError::CertificateRefused),
        other => Err(ConnectError::Protocol(format!(
            "HTTP {other} from /auth/token"
        ))),
    }
}

fn classify_http(err: &reqwest::Error) -> ConnectError {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(err);
    while let Some(e) = source {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            if crate::status::is_certificate_alert(io) {
                return ConnectError::CertificateRefused;
            }
        }
        if let Some(rustls::Error::AlertReceived(_)) = e.downcast_ref::<rustls::Error>() {
            return ConnectError::CertificateRefused;
        }
        source = e.source();
    }
    ConnectError::Unreachable
}

fn random_token(bytes: usize) -> Result<String, SignInError> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|_| SignInError::NoRandomness)?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

#[cfg(test)]
mod tests {
    use super::*;

    const REDIRECT: &str = "http://127.0.0.1:5000/callback";

    #[test]
    fn the_callback_gives_the_code_only_with_the_right_state() {
        let ok = parse_callback(
            "GET /callback?code=abc&state=s1 HTTP/1.1\r\n",
            REDIRECT,
            "s1",
        );
        assert_eq!(ok, Callback::Code("abc".into()));
        let bad = parse_callback(
            "GET /callback?code=abc&state=zz HTTP/1.1\r\n",
            REDIRECT,
            "s1",
        );
        assert_eq!(bad, Callback::StateMismatch);
        let other = parse_callback("GET /favicon.ico HTTP/1.1\r\n", REDIRECT, "s1");
        assert_eq!(other, Callback::Other);
        let post = parse_callback(
            "POST /callback?code=a&state=s1 HTTP/1.1\r\n",
            REDIRECT,
            "s1",
        );
        assert_eq!(post, Callback::Other);
    }

    #[test]
    fn a_credential_never_prints_its_token() {
        let c = Credential::LongLived {
            token: "TEST-TOKEN-NOT-REAL".into(),
        };
        assert!(!format!("{c:?}").contains("TEST-TOKEN"));
    }

    #[tokio::test]
    async fn the_authorize_url_carries_pkce_and_a_loopback_client() {
        let base = Url::parse("http://10.0.0.5:8123").unwrap_or_else(|e| panic!("{e}"));
        let p = PendingSignIn::start(&base)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        let url = p.authorize_url().clone();
        let q: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(url.path(), "/auth/authorize");
        assert_eq!(
            q.get("code_challenge_method").map(String::as_str),
            Some("S256")
        );
        assert!(q
            .get("client_id")
            .is_some_and(|c| c.starts_with("http://127.0.0.1:")));
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(p.verifier.as_bytes()));
        assert_eq!(q.get("code_challenge"), Some(&challenge));
    }
}
