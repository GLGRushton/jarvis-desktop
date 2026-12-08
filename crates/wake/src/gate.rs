//! The gate: audio stays on the PC until the wake word fires.
//!
//! The gate owns every frame the microphone gives it. While listening it keeps only a short
//! pre-roll in memory and passes nothing on. When the detector fires it keeps buffering until the
//! app has opened a pipeline run and hands over a sink with [`WakeGate::begin_stream`]; only then
//! do the pre-roll and the live frames leave, and only until [`WakeGate::end_turn`].
//!
//! There is no way to give the gate a sink before a detection, so the rule is structural, not a
//! check that could be forgotten.

use std::collections::VecDeque;
use std::fmt;

use crate::detector::{Detection, Detector, WakeError, SAMPLE_RATE};

/// What the indicator shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IndicatorState {
    /// The wake word is turned off; frames are dropped.
    Off,
    /// Listening for the wake word; nothing leaves the PC.
    Listening,
    /// The wake word fired; audio is held on the PC while the pipeline run opens.
    Triggered,
    /// Audio is being sent to Home Assistant.
    Streaming,
}

/// Where audio goes once the wake word has fired: the app's pipeline sender.
pub trait AudioSink {
    /// Sends 16 kHz mono samples. An error means the run is gone; the gate ends the turn.
    fn send(&mut self, samples: &[i16]) -> Result<(), SinkClosed>;
}

/// The sink can take no more audio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SinkClosed;

impl fmt::Display for SinkClosed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("audio sink closed")
    }
}

impl std::error::Error for SinkClosed {}

/// How much audio the gate may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateConfig {
    /// Samples kept before a detection, so the words around "hey Jarvis" are not lost. Default 1 s.
    pub preroll_samples: usize,
    /// Samples held after a detection while waiting for [`WakeGate::begin_stream`]. If the run has
    /// not opened by then, the gate drops the audio and listens again. Default 5 s.
    pub hold_samples: usize,
}

impl Default for GateConfig {
    fn default() -> Self {
        let second = SAMPLE_RATE as usize;
        Self {
            preroll_samples: second,
            hold_samples: 5 * second,
        }
    }
}

/// What happened to a frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GateEvent {
    /// Nothing worth telling the app.
    Quiet,
    /// The wake word fired: open a pipeline run and call [`WakeGate::begin_stream`].
    Detected(Detection),
    /// The run did not open within [`GateConfig::hold_samples`]; the audio was dropped.
    HoldExpired,
    /// The sink refused audio; the turn has ended.
    SinkClosed,
}

/// [`WakeGate::begin_stream`] was called when the wake word had not fired.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NotTriggered;

impl fmt::Display for NotTriggered {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the wake word has not fired")
    }
}

impl std::error::Error for NotTriggered {}

type StateHook = Box<dyn FnMut(IndicatorState) + Send>;

/// Holds microphone audio on the PC until the detector fires. See the module documentation.
pub struct WakeGate<D, S> {
    detector: D,
    config: GateConfig,
    state: IndicatorState,
    buffer: VecDeque<i16>,
    sink: Option<S>,
    on_state: Option<StateHook>,
}

impl<D: Detector, S: AudioSink> WakeGate<D, S> {
    /// A gate that starts [`IndicatorState::Off`].
    pub fn new(detector: D, config: GateConfig) -> Self {
        Self {
            detector,
            config,
            state: IndicatorState::Off,
            buffer: VecDeque::with_capacity(config.preroll_samples),
            sink: None,
            on_state: None,
        }
    }

    /// Calls `hook` with every change of state, for the visible indicator.
    pub fn on_state_change(&mut self, hook: impl FnMut(IndicatorState) + Send + 'static) {
        self.on_state = Some(Box::new(hook));
    }

    /// The current state.
    pub fn state(&self) -> IndicatorState {
        self.state
    }

    /// The detector, to change its settings.
    pub fn detector_mut(&mut self) -> &mut D {
        &mut self.detector
    }

    /// Samples held on the PC right now.
    pub fn buffered_samples(&self) -> usize {
        self.buffer.len()
    }

    /// Starts listening (the person opted in). Does nothing if already on.
    pub fn enable(&mut self) {
        if self.state == IndicatorState::Off {
            self.set_state(IndicatorState::Listening);
        }
    }

    /// Stops listening and drops everything held, including any open stream.
    pub fn disable(&mut self) {
        self.clear();
        self.set_state(IndicatorState::Off);
    }

    /// Takes the next microphone frame (16 kHz mono, any length).
    pub fn push(&mut self, frame: &[i16]) -> Result<GateEvent, WakeError> {
        match self.state {
            IndicatorState::Off => Ok(GateEvent::Quiet),
            IndicatorState::Listening => {
                self.hold(frame, self.config.preroll_samples);
                match self.detector.feed(frame)? {
                    Some(detection) => {
                        self.set_state(IndicatorState::Triggered);
                        Ok(GateEvent::Detected(detection))
                    }
                    None => Ok(GateEvent::Quiet),
                }
            }
            IndicatorState::Triggered => {
                let limit = self.config.preroll_samples + self.config.hold_samples;
                if self.buffer.len() + frame.len() > limit {
                    self.end_turn();
                    return Ok(GateEvent::HoldExpired);
                }
                self.buffer.extend(frame);
                Ok(GateEvent::Quiet)
            }
            IndicatorState::Streaming => {
                let sent = match self.sink.as_mut() {
                    Some(sink) => sink.send(frame),
                    None => Err(SinkClosed),
                };
                if sent.is_err() {
                    self.end_turn();
                    return Ok(GateEvent::SinkClosed);
                }
                Ok(GateEvent::Quiet)
            }
        }
    }

    /// Hands over the pipeline's sink after a detection: sends the held audio, then live frames.
    /// Refused unless the state is [`IndicatorState::Triggered`]. If the sink refuses the held
    /// audio, the turn ends and the result is `Ok(GateEvent::SinkClosed)`.
    pub fn begin_stream(&mut self, mut sink: S) -> Result<GateEvent, NotTriggered> {
        if self.state != IndicatorState::Triggered {
            return Err(NotTriggered);
        }
        let held = self.buffer.make_contiguous();
        if !held.is_empty() && sink.send(held).is_err() {
            self.end_turn();
            return Ok(GateEvent::SinkClosed);
        }
        self.buffer.clear();
        self.sink = Some(sink);
        self.set_state(IndicatorState::Streaming);
        Ok(GateEvent::Quiet)
    }

    /// Ends the turn (run ended, error, or the app gave up): drops the sink and anything held,
    /// forgets the audio the detector heard, and listens again. Does nothing when off.
    pub fn end_turn(&mut self) {
        if self.state == IndicatorState::Off {
            return;
        }
        self.clear();
        self.set_state(IndicatorState::Listening);
    }

    fn clear(&mut self) {
        self.sink = None;
        self.buffer.clear();
        self.detector.reset();
    }

    /// Adds a frame to the buffer, keeping at most `limit` samples (the newest).
    fn hold(&mut self, frame: &[i16], limit: usize) {
        let frame = &frame[frame.len().saturating_sub(limit)..];
        let overflow = (self.buffer.len() + frame.len()).saturating_sub(limit);
        self.buffer.drain(..overflow);
        self.buffer.extend(frame);
    }

    fn set_state(&mut self, state: IndicatorState) {
        if self.state != state {
            self.state = state;
            if let Some(hook) = self.on_state.as_mut() {
                hook(state);
            }
        }
    }
}
