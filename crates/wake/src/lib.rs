//! jarvis-wake: the opt-in "hey Jarvis" wake word for Jarvis Desk, and the gate that keeps
//! microphone audio on the PC until it fires.
//!
//! No audio device code lives here. The app feeds 16 kHz mono `i16` frames from the microphone into
//! a [`WakeGate`]; the gate runs a [`Detector`] over them and passes audio to an [`AudioSink`]
//! (the pipeline sender) only after a detection, and only until the turn ends.
//!
//! The detector shipped here is [`OpenWakeWord`], which runs openWakeWord's published "hey jarvis"
//! model with tract, a pure-Rust ONNX runtime, so no native DLL is needed. The model files are
//! downloaded on opt-in and checked against pinned hashes; see [`models`] for why they are not in
//! the repository.

mod detector;
mod gate;
pub mod models;
mod oww;

pub use detector::{
    Detection, Detector, DetectorConfig, Sensitivity, Trigger, WakeError, CHUNK_SAMPLES,
    SAMPLE_RATE,
};
pub use gate::{
    AudioSink, GateConfig, GateEvent, IndicatorState, NotTriggered, SinkClosed, WakeGate,
};
pub use oww::{HeyJarvisModel, OpenWakeWord};
