//! Microphone audio as 20 ms frames of 16 kHz mono PCM: the pure pipeline, testable without a
//! device. The device glue is in [`crate::device`].

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use cpal::{FromSample, Sample};
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::mpsc::Sender;

use crate::resample::{downmix, to_i16, Resampler};

/// The rate Home Assistant's pipeline is asked for.
pub const SAMPLE_RATE: u32 = 16_000;
/// Samples in one 20 ms frame at [`SAMPLE_RATE`].
pub const FRAME_SAMPLES: usize = 320;

/// Cuts a stream of samples into frames of exactly [`FRAME_SAMPLES`].
#[derive(Debug, Default)]
pub struct Framer {
    pending: Vec<i16>,
}

impl Framer {
    /// Adds samples and calls `emit` with every frame they complete. A partial frame is kept for
    /// the next call (and dropped when the capture stops: it is under 20 ms).
    pub fn push(&mut self, samples: &[i16], mut emit: impl FnMut(Vec<i16>)) {
        let mut rest = samples;
        while !rest.is_empty() {
            if self.pending.capacity() == 0 {
                self.pending.reserve_exact(FRAME_SAMPLES);
            }
            let take = (FRAME_SAMPLES - self.pending.len()).min(rest.len());
            self.pending.extend_from_slice(&rest[..take]);
            rest = &rest[take..];
            if self.pending.len() == FRAME_SAMPLES {
                emit(std::mem::take(&mut self.pending));
            }
        }
    }

    /// Samples waiting for a full frame.
    pub fn pending(&self) -> usize {
        self.pending.len()
    }
}

/// Counters for one capture, shared with the audio thread.
#[derive(Debug, Default)]
pub struct CaptureCounters {
    sent: AtomicU64,
    dropped: AtomicU64,
    failed: AtomicBool,
}

/// What a capture has done so far.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CaptureStats {
    /// Frames handed to the channel.
    pub frames_sent: u64,
    /// Frames dropped because the channel was full (the receiver fell behind).
    pub frames_dropped: u64,
    /// The device reported an error (unplugged, taken away); the capture has ended.
    pub device_failed: bool,
}

impl CaptureCounters {
    /// A snapshot of the counters.
    pub fn stats(&self) -> CaptureStats {
        CaptureStats {
            frames_sent: self.sent.load(Ordering::Relaxed),
            frames_dropped: self.dropped.load(Ordering::Relaxed),
            device_failed: self.failed.load(Ordering::Relaxed),
        }
    }

    pub(crate) fn mark_failed(&self) {
        self.failed.store(true, Ordering::Relaxed);
    }
}

/// Device samples in, frames out: downmix, resample to 16 kHz, quantise, frame, `try_send`.
/// Never blocks, so it is safe to run inside the audio callback.
#[derive(Debug)]
pub struct CapturePipeline {
    channels: usize,
    resampler: Resampler,
    framer: Framer,
    mono: Vec<f32>,
    resampled: Vec<f32>,
    pcm: Vec<i16>,
    frames: Option<Sender<Vec<i16>>>,
    counters: Arc<CaptureCounters>,
}

impl CapturePipeline {
    /// A pipeline for a device giving `channels` interleaved channels at `rate` Hz.
    pub fn new(
        rate: u32,
        channels: usize,
        frames: Sender<Vec<i16>>,
        counters: Arc<CaptureCounters>,
    ) -> Self {
        Self {
            channels: channels.max(1),
            resampler: Resampler::new(rate, SAMPLE_RATE),
            framer: Framer::default(),
            mono: Vec::new(),
            resampled: Vec::new(),
            pcm: Vec::new(),
            frames: Some(frames),
            counters,
        }
    }

    /// Feeds one device callback's worth of interleaved samples, in any format cpal offers.
    pub fn push<T>(&mut self, interleaved: &[T])
    where
        T: Sample,
        f32: FromSample<T>,
    {
        if self.frames.is_none() {
            return;
        }
        self.mono.clear();
        downmix(interleaved, self.channels, &mut self.mono);
        self.resampled.clear();
        self.resampler.process(&self.mono, &mut self.resampled);
        self.pcm.clear();
        self.pcm.extend(self.resampled.iter().map(|&s| to_i16(s)));

        let Self {
            framer,
            pcm,
            frames,
            counters,
            ..
        } = self;
        framer.push(pcm, |frame| {
            let Some(tx) = frames.as_ref() else { return };
            match tx.try_send(frame) {
                Ok(()) => {
                    counters.sent.fetch_add(1, Ordering::Relaxed);
                }
                Err(TrySendError::Full(_)) => {
                    counters.dropped.fetch_add(1, Ordering::Relaxed);
                }
                // The turn has ended; stop sending (and drop our sender).
                Err(TrySendError::Closed(_)) => *frames = None,
            }
        });
    }

    /// True once the receiver has gone.
    pub fn is_closed(&self) -> bool {
        self.frames.is_none()
    }
}
