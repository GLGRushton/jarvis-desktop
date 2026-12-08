//! Reading the core's JSON through ingress.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{ACCEPT, CACHE_CONTROL, COOKIE};
use serde::Serialize;
use serde_json::Value;

use crate::cache::Cache;
use crate::error::CoreError;
use crate::route::AllowList;
use crate::session::{Clock, IngressSession, Ticket};

/// Deadline for one JSON request, from sending it to the last byte of the answer.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
/// The largest JSON answer accepted.
pub const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

/// One route's data, fresh or from the cache.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fetched {
    pub data: Value,
    /// When this copy was fetched from the core, in ms since the Unix epoch.
    pub fetched_at_ms: u64,
    /// True when the core could not be asked and this is the last good copy.
    pub stale: bool,
    /// Why it is stale: `"unreachable"` or `"core_unavailable"`. `None` when fresh.
    pub stale_reason: Option<&'static str>,
}

/// Reads allow-listed routes from the core as the signed-in person.
pub struct CoreClient {
    http: reqwest::Client,
    session: Arc<IngressSession>,
    cache: Option<Cache>,
    allow: AllowList,
    clock: Arc<dyn Clock>,
    /// Bumped by [`Self::forget`], so an answer that arrives after a sign-out is not cached.
    epoch: AtomicU64,
}

impl CoreClient {
    /// `http` is Home Assistant's client (`jarvis_assist::server::http_client`), so the same TLS
    /// settings and client certificate apply.
    pub fn new(
        http: reqwest::Client,
        session: Arc<IngressSession>,
        cache: Option<Cache>,
        allow: AllowList,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            http,
            session,
            cache,
            allow,
            clock,
            epoch: AtomicU64::new(0),
        }
    }

    pub fn session(&self) -> &Arc<IngressSession> {
        &self.session
    }

    pub fn allow(&self) -> &AllowList {
        &self.allow
    }

    pub(crate) fn http(&self) -> &reqwest::Client {
        &self.http
    }

    /// GET `route` (such as `/api/v1/health`) and parse it as JSON. When the house or the core is
    /// down, the last good copy comes back marked stale; when the person is signed out or not
    /// allowed, never.
    pub async fn get_json(&self, route: &str) -> Result<Fetched, CoreError> {
        let route = self.allow.check(route).ok_or(CoreError::RouteRefused)?;
        let epoch = self.epoch.load(Ordering::SeqCst);
        match self.fetch(&route).await {
            Ok(data) => {
                let now = self.clock.now_ms();
                if let Some(cache) = &self.cache {
                    if self.epoch.load(Ordering::SeqCst) == epoch {
                        cache.put(&route, now, &data).await;
                    }
                }
                Ok(Fetched {
                    data,
                    fetched_at_ms: now,
                    stale: false,
                    stale_reason: None,
                })
            }
            Err(e) if e.may_use_cache() => {
                let Some(cache) = &self.cache else {
                    return Err(e);
                };
                match cache.get(&route).await {
                    Some((data, fetched_at_ms)) => Ok(Fetched {
                        data,
                        fetched_at_ms,
                        stale: true,
                        stale_reason: Some(e.code()),
                    }),
                    None => Err(e),
                }
            }
            Err(CoreError::SignedOut) => {
                // Refused by Home Assistant itself: nobody's data stays on the disk.
                self.forget().await;
                Err(CoreError::SignedOut)
            }
            Err(e) => Err(e),
        }
    }

    /// Sign-out or sign-in: forget the session and the cached data.
    pub async fn forget(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        self.session.clear().await;
        if let Some(cache) = &self.cache {
            cache.clear().await;
        }
    }

    async fn fetch(&self, route: &str) -> Result<Value, CoreError> {
        let ticket = self.session.ticket().await?;
        match self.fetch_with(&ticket, route).await {
            // The session lapsed or the Supervisor restarted: one retry with a new session.
            Err(CoreError::SignedOut) => {
                self.session.refused(&ticket.session).await;
                let ticket = self.session.ticket().await?;
                match self.fetch_with(&ticket, route).await {
                    // Home Assistant signs this person in but ingress still refuses them.
                    Err(CoreError::SignedOut) => {
                        self.session.refused(&ticket.session).await;
                        Err(CoreError::NotAllowed)
                    }
                    other => other,
                }
            }
            other => other,
        }
    }

    async fn fetch_with(&self, ticket: &Ticket, route: &str) -> Result<Value, CoreError> {
        let url = ticket.url_for(route).ok_or(CoreError::RouteRefused)?;
        let attempt = async {
            let mut resp = self
                .http
                .get(url)
                .header(COOKIE, ticket.cookie())
                .header(ACCEPT, "application/json")
                .header(CACHE_CONTROL, "no-cache")
                .send()
                .await
                .map_err(|_| CoreError::Unreachable)?;
            let status = resp.status().as_u16();
            if !(200..300).contains(&status) {
                return Err(CoreError::from_status(status));
            }
            let mut body = Vec::new();
            while let Some(chunk) = resp.chunk().await.map_err(|_| CoreError::Unreachable)? {
                if body.len() + chunk.len() > MAX_BODY_BYTES {
                    return Err(CoreError::Protocol("answer too large".into()));
                }
                body.extend_from_slice(&chunk);
            }
            serde_json::from_slice(&body).map_err(|_| CoreError::Protocol("not JSON".into()))
        };
        tokio::time::timeout(FETCH_TIMEOUT, attempt)
            .await
            .unwrap_or(Err(CoreError::Unreachable))
    }
}
