//! Jarvis Desk's Home Assistant connection (cards D-2, D-3 and D-4).
//!
//! Everything here talks to Home Assistant only, as the signed-in person: the WebSocket API,
//! `assist_pipeline/run`, and `/auth/*` for signing in. No UI and no audio device; the app feeds
//! audio frames in and plays the URL it is given. The message shapes come from spike D-0
//! (`docs/spikes/d-0-assist-client.md`), run against Home Assistant 2026.12.0.

pub mod auth;
pub mod backoff;
pub mod client;
pub mod conn;
pub mod protocol;
pub mod server;
pub mod status;
pub mod turn;

/// The audio format sent to Home Assistant: 16 kHz, mono, 16-bit little-endian PCM.
pub const SAMPLE_RATE: u32 = 16_000;

pub use auth::{Credential, PendingSignIn, TokenSource};
pub use client::{spawn, CommandError, Handle, Request, COMMAND_TIMEOUT};
pub use server::Server;
pub use status::{ConnectError, Status};
pub use turn::{TurnEvent, TurnOptions};
