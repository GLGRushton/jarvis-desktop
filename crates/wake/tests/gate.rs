//! The gate, driven by a scripted detector: nothing leaves before a detection, the pre-roll is
//! bounded, and nothing leaves after the turn ends.

#![allow(clippy::expect_used, clippy::unwrap_used)] // Tests may panic on a broken fixture.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use jarvis_wake::{
    AudioSink, Detection, Detector, GateConfig, GateEvent, IndicatorState, NotTriggered,
    SinkClosed, WakeError, WakeGate,
};

/// Fires once it has heard `fire_after` samples (counted from the last reset), if set.
#[derive(Default)]
struct ScriptedDetector {
    fire_after: Option<usize>,
    heard: usize,
    resets: usize,
    fail: bool,
}

impl Detector for ScriptedDetector {
    fn feed(&mut self, samples: &[i16]) -> Result<Option<Detection>, WakeError> {
        if self.fail {
            return Err(WakeError::Model("scripted failure".into()));
        }
        let before = self.heard;
        self.heard += samples.len();
        Ok(match self.fire_after {
            Some(at) if before < at && self.heard >= at => Some(Detection { score: 0.9 }),
            _ => None,
        })
    }

    fn reset(&mut self) {
        self.heard = 0;
        self.resets += 1;
    }
}

#[derive(Clone, Default)]
struct RecordingSink {
    sent: Rc<RefCell<Vec<i16>>>,
    refuse: bool,
}

impl AudioSink for RecordingSink {
    fn send(&mut self, samples: &[i16]) -> Result<(), SinkClosed> {
        if self.refuse {
            return Err(SinkClosed);
        }
        self.sent.borrow_mut().extend_from_slice(samples);
        Ok(())
    }
}

/// A microphone whose samples count up, so continuity can be checked.
struct Counter(i32);

impl Counter {
    fn frame(&mut self, len: usize) -> Vec<i16> {
        (0..len)
            .map(|_| {
                self.0 += 1;
                (self.0 % 30_000) as i16
            })
            .collect()
    }
}

const CONFIG: GateConfig = GateConfig {
    preroll_samples: 16_000,
    hold_samples: 32_000,
};

fn gate(fire_after: Option<usize>) -> WakeGate<ScriptedDetector, RecordingSink> {
    let detector = ScriptedDetector {
        fire_after,
        ..Default::default()
    };
    let mut gate = WakeGate::new(detector, CONFIG);
    gate.enable();
    gate
}

fn assert_counts_up(samples: &[i16]) {
    for pair in samples.windows(2) {
        assert_eq!(
            (i32::from(pair[0]) + 1) % 30_000,
            i32::from(pair[1]) % 30_000
        );
    }
}

#[test]
fn no_frame_leaves_before_a_detection() {
    let mut gate = gate(None);
    let mut mic = Counter(0);
    for _ in 0..1_000 {
        assert_eq!(gate.push(&mic.frame(480)).ok(), Some(GateEvent::Quiet));
        assert_eq!(gate.state(), IndicatorState::Listening);
    }
    let sink = RecordingSink::default();
    assert_eq!(gate.begin_stream(sink.clone()), Err(NotTriggered));
    assert!(sink.sent.borrow().is_empty());
    assert_eq!(gate.state(), IndicatorState::Listening);
}

#[test]
fn pre_roll_is_bounded_whatever_the_frame_sizes() {
    let mut gate = gate(None);
    let mut mic = Counter(0);
    for len in [1, 160, 1280, 999, 16_000, 40_000, 7, 3_000]
        .iter()
        .cycle()
        .take(200)
    {
        gate.push(&mic.frame(*len)).ok();
        assert!(gate.buffered_samples() <= CONFIG.preroll_samples);
    }
    assert_eq!(gate.buffered_samples(), CONFIG.preroll_samples);
}

#[test]
fn detection_sends_the_newest_pre_roll_then_held_then_live_audio_in_order() {
    // Fires part-way through the 20th frame of 1280.
    let mut gate = gate(Some(19 * 1280 + 5));
    let mut mic = Counter(0);
    let mut event = GateEvent::Quiet;
    for _ in 0..20 {
        event = gate.push(&mic.frame(1280)).unwrap_or(GateEvent::Quiet);
    }
    assert!(matches!(event, GateEvent::Detected(_)));
    assert_eq!(gate.state(), IndicatorState::Triggered);

    // The run takes a moment to open; audio is held, not sent.
    for _ in 0..5 {
        assert_eq!(gate.push(&mic.frame(1280)).ok(), Some(GateEvent::Quiet));
    }
    let sink = RecordingSink::default();
    assert_eq!(gate.begin_stream(sink.clone()), Ok(GateEvent::Quiet));
    assert_eq!(gate.state(), IndicatorState::Streaming);
    assert_eq!(sink.sent.borrow().len(), CONFIG.preroll_samples + 5 * 1280);
    assert_eq!(
        sink.sent.borrow().first().copied(),
        Some((20 * 1280 - 16_000 + 1) as i16)
    );

    for _ in 0..10 {
        gate.push(&mic.frame(1280)).ok();
    }
    let sent = sink.sent.borrow();
    assert_eq!(sent.len(), CONFIG.preroll_samples + 15 * 1280);
    assert_eq!(sent.last().copied(), Some(((35 * 1280) % 30_000) as i16));
    assert_counts_up(&sent);
}

#[test]
fn nothing_leaves_after_the_turn_ends_and_the_detector_forgets() {
    let mut gate = gate(Some(1280));
    let mut mic = Counter(0);
    assert!(matches!(
        gate.push(&mic.frame(1280)),
        Ok(GateEvent::Detected(_))
    ));
    let sink = RecordingSink::default();
    assert!(gate.begin_stream(sink.clone()).is_ok());
    gate.push(&mic.frame(1280)).ok();
    let sent_during_turn = sink.sent.borrow().len();
    assert_eq!(sent_during_turn, 2 * 1280);

    gate.end_turn();
    assert_eq!(gate.state(), IndicatorState::Listening);
    assert_eq!(gate.buffered_samples(), 0);
    assert_eq!(gate.detector_mut().resets, 1);
    for _ in 0..100 {
        gate.push(&mic.frame(640)).ok();
    }
    assert_eq!(sink.sent.borrow().len(), sent_during_turn);
}

#[test]
fn a_run_that_never_opens_drops_the_held_audio() {
    let mut gate = gate(Some(1280));
    let mut mic = Counter(0);
    assert!(matches!(
        gate.push(&mic.frame(1280)),
        Ok(GateEvent::Detected(_))
    ));
    let mut expired = false;
    for _ in 0..100 {
        assert!(gate.buffered_samples() <= CONFIG.preroll_samples + CONFIG.hold_samples);
        if gate.push(&mic.frame(1280)).ok() == Some(GateEvent::HoldExpired) {
            expired = true;
            break;
        }
    }
    assert!(expired);
    assert_eq!(gate.state(), IndicatorState::Listening);
    assert_eq!(gate.buffered_samples(), 0);
}

#[test]
fn a_closed_sink_ends_the_turn() {
    let mut gate = gate(Some(1280));
    let mut mic = Counter(0);
    assert!(matches!(
        gate.push(&mic.frame(1280)),
        Ok(GateEvent::Detected(_))
    ));
    let refusing = RecordingSink {
        refuse: true,
        ..Default::default()
    };
    assert_eq!(gate.begin_stream(refusing), Ok(GateEvent::SinkClosed));
    assert_eq!(gate.state(), IndicatorState::Listening);
    assert_eq!(gate.buffered_samples(), 0);
}

#[test]
fn off_drops_frames_and_does_not_listen() {
    let detector = ScriptedDetector {
        fire_after: Some(1),
        ..Default::default()
    };
    let mut gate: WakeGate<_, RecordingSink> = WakeGate::new(detector, CONFIG);
    let mut mic = Counter(0);
    assert_eq!(gate.state(), IndicatorState::Off);
    assert_eq!(gate.push(&mic.frame(1280)).ok(), Some(GateEvent::Quiet));
    assert_eq!(gate.buffered_samples(), 0);
    assert_eq!(gate.detector_mut().heard, 0);

    gate.enable();
    assert!(matches!(
        gate.push(&mic.frame(1280)),
        Ok(GateEvent::Detected(_))
    ));
    gate.disable();
    assert_eq!(gate.state(), IndicatorState::Off);
    assert_eq!(gate.buffered_samples(), 0);
    assert_eq!(
        gate.begin_stream(RecordingSink::default()),
        Err(NotTriggered)
    );
}

#[test]
fn a_failing_detector_sends_nothing() {
    let detector = ScriptedDetector {
        fail: true,
        ..Default::default()
    };
    let mut gate: WakeGate<_, RecordingSink> = WakeGate::new(detector, CONFIG);
    gate.enable();
    assert!(gate.push(&[0; 1280]).is_err());
    assert_eq!(gate.state(), IndicatorState::Listening);
    assert_eq!(
        gate.begin_stream(RecordingSink::default()),
        Err(NotTriggered)
    );
}

#[test]
fn indicator_hook_sees_every_state_change() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let detector = ScriptedDetector {
        fire_after: Some(1280),
        ..Default::default()
    };
    let mut gate: WakeGate<_, RecordingSink> = WakeGate::new(detector, CONFIG);
    let log = Arc::clone(&seen);
    gate.on_state_change(move |state| log.lock().map(|mut v| v.push(state)).unwrap_or(()));

    gate.enable();
    gate.push(&[0; 1280]).ok();
    gate.begin_stream(RecordingSink::default()).ok();
    gate.end_turn();
    gate.disable();

    use IndicatorState::*;
    assert_eq!(
        *seen.lock().unwrap_or_else(|e| e.into_inner()),
        vec![Listening, Triggered, Streaming, Listening, Off]
    );
}
