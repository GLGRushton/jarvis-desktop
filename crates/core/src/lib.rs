//! Jarvis Desk's read-only view of the Jarvis core (card D-6).
//!
//! Everything goes through Home Assistant ingress as the signed-in person: the app's own
//! WebSocket (crate `jarvis-assist`) asks Home Assistant for an ingress session
//! (`supervisor/ingress/session`, Home Assistant 2026.11 and later), and plain HTTPS requests
//! carry it as the `ingress_session` cookie to `/api/hassio_ingress/<token>/<route>`. The
//! Supervisor then tells the core who is asking (`X-Remote-User-*`), and the core's `admit()`
//! decides what they may see. The app never talks to the core directly and holds no core secret.
//!
//! - [`IngressSession`]: finds the Jarvis app, gets a session, keeps it alive, replaces it on a 401.
//! - [`CoreClient::get_json`]: one allow-listed route, with an honest error and an offline cache.
//! - [`sse::subscribe`]: the core's invalidation stream, reconnecting with `Last-Event-ID`.
//! - [`CoreClient::act`]: one tap on a plugin screen, the only POST the app makes (card D-8).

pub mod act;
pub mod cache;
pub mod client;
pub mod error;
pub mod route;
pub mod session;
pub mod sse;

pub use cache::Cache;
pub use client::{CoreClient, Fetched, Picture};
pub use error::CoreError;
pub use route::AllowList;
pub use session::{Clock, Commands, IngressSession, SystemClock, Ticket};
pub use sse::Invalidation;
