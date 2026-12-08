//! Jarvis Desk's audio devices.
//!
//! - [`Microphone`]: opens the input when a push-to-talk press (or the wake word) needs it and
//!   delivers 20 ms frames of 16 kHz mono 16-bit PCM into a tokio channel, from the moment
//!   [`Microphone::start`] is called. [`Microphone::stop`] closes the device and the channel, which
//!   ends the spoken turn in `jarvis-assist`.
//! - [`Playback`]: plays the reply's MP3 as its bytes arrive from the app's HTTP fetch, with
//!   [`Playback::stop`] for the hotkey's second press and [`Playback::finished`] so the app keeps
//!   the microphone closed until the speaker is quiet (lesson 6).
//!
//! The conversions ([`resample`], [`capture::Framer`], [`capture::CapturePipeline`], [`decode`])
//! are pure and tested on Linux without a device; [`device`] is the thin cpal layer.

pub mod capture;
pub mod decode;
pub mod device;
pub mod playback;
pub mod resample;

use std::sync::mpsc as std_mpsc;
use std::sync::Arc;
use std::thread::JoinHandle;

use tokio::sync::mpsc::Sender;

pub use capture::{CaptureStats, FRAME_SAMPLES, SAMPLE_RATE};
pub use device::{input_devices, output_devices};
pub use playback::{Playback, PlaybackEnd};

use capture::CaptureCounters;
use device::Control;

/// Why audio could not be captured or played.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AudioError {
    /// There is no default device of that kind.
    NoDevice,
    /// The chosen device is not there (unplugged or renamed).
    DeviceNotFound(String),
    /// The device only offers a sample format this crate does not handle.
    Unsupported(String),
    /// The device or the audio system refused.
    Device(String),
    /// The reply audio could not be decoded.
    Decode(String),
}

impl std::fmt::Display for AudioError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoDevice => f.write_str("no audio device"),
            Self::DeviceNotFound(n) => write!(f, "audio device not found: {n}"),
            Self::Unsupported(s) => write!(f, "unsupported sample format: {s}"),
            Self::Device(e) => write!(f, "audio device error: {e}"),
            Self::Decode(e) => write!(f, "could not decode the reply audio: {e}"),
        }
    }
}

impl std::error::Error for AudioError {}

/// The microphone. Closed (light off) until [`Microphone::start`].
#[derive(Debug, Default)]
pub struct Microphone {
    device: Option<String>,
    active: Option<Active>,
}

#[derive(Debug)]
struct Active {
    control: std_mpsc::Sender<Control>,
    thread: Option<JoinHandle<()>>,
    counters: Arc<CaptureCounters>,
}

impl Microphone {
    /// The microphone named `device` (as [`input_devices`] lists it), or the default one.
    pub fn new(device: Option<String>) -> Self {
        Self {
            device,
            active: None,
        }
    }

    /// Opens the device and starts sending frames to `frames` straight away; returns once it is
    /// capturing (a few to tens of milliseconds; call it from a blocking-safe place if that
    /// matters). A capture already running is stopped first. Frames are sent with `try_send`:
    /// when the channel is full they are dropped and counted, never waited for.
    pub fn start(&mut self, frames: Sender<Vec<i16>>) -> Result<(), AudioError> {
        self.stop();
        let counters = Arc::new(CaptureCounters::default());
        let (control, thread) =
            device::spawn_capture(self.device.clone(), frames, Arc::clone(&counters))?;
        self.active = Some(Active {
            control,
            thread: Some(thread),
            counters,
        });
        Ok(())
    }

    /// Closes the device and drops the sender, which ends the speech for `jarvis-assist`.
    /// Returns what the capture did. Does nothing (and returns zeroes) when not running.
    pub fn stop(&mut self) -> CaptureStats {
        let Some(mut active) = self.active.take() else {
            return CaptureStats::default();
        };
        let _ = active.control.send(Control::Stop);
        if let Some(t) = active.thread.take() {
            let _ = t.join();
        }
        active.counters.stats()
    }

    /// True while a capture is open. A device that failed stays "open" until [`Microphone::stop`];
    /// see [`CaptureStats::device_failed`].
    pub fn is_running(&self) -> bool {
        self.active.is_some()
    }

    /// The running capture's counters (zeroes when stopped).
    pub fn stats(&self) -> CaptureStats {
        self.active
            .as_ref()
            .map(|a| a.counters.stats())
            .unwrap_or_default()
    }
}

impl Drop for Microphone {
    fn drop(&mut self) {
        self.stop();
    }
}
