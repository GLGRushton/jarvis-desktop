//! Playing the reply: MP3 chunks in, sound out, with a handle to stop it and to wait for the end.
//!
//! One thread per playback owns the output stream and runs the decoder. Decoded audio is turned
//! into mono at the device's rate and queued; the device callback copies it to every channel. The
//! thread publishes the outcome only after the output stream is closed, so the app can keep the
//! microphone shut until then (lesson 6).

use std::any::Any;
use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use bytes::Bytes;
use cpal::{FromSample, Sample};
use tokio::sync::{mpsc, watch};

use crate::decode::{decode_mp3, DecodeEnd, StopSignal};
use crate::resample::{downmix, Resampler};
use crate::AudioError;

/// How a playback ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlaybackEnd {
    /// Everything was played.
    Finished,
    /// [`Playback::stop`] was called (or the handle dropped).
    Stopped,
    /// The audio could not be decoded or the device failed.
    Failed(AudioError),
}

/// A reply being played. Dropping it stops the playback.
#[derive(Debug)]
pub struct Playback {
    stop: Arc<StopSignal>,
    queue: Arc<PcmQueue>,
    done: watch::Receiver<Option<PlaybackEnd>>,
}

impl Playback {
    /// Stops at once: the device goes silent on its next callback and the stream closes.
    pub fn stop(&self) {
        self.stop.stop();
        self.queue.wake();
    }

    /// The outcome, once the output stream has closed.
    pub fn outcome(&self) -> Option<PlaybackEnd> {
        self.done.borrow().clone()
    }

    /// Waits until the playback has ended and its output stream is closed. Cancel-safe.
    pub async fn finished(&self) -> PlaybackEnd {
        let mut done = self.done.clone();
        let end = match done.wait_for(Option::is_some).await {
            Ok(v) => v.clone().unwrap_or(PlaybackEnd::Stopped),
            Err(_) => PlaybackEnd::Failed(AudioError::Device("playback thread ended".into())),
        };
        end
    }

    /// Starts playing on the named output device (or the default one), as soon as enough of
    /// `chunks` has arrived. The app closes the sender when the HTTP body ends. Returns once the
    /// device is open; an error here means nothing will play.
    pub fn start(device: Option<&str>, chunks: mpsc::Receiver<Bytes>) -> Result<Self, AudioError> {
        let device = device.map(str::to_owned);
        Self::spawn(chunks, move |queue, stop| {
            crate::device::open_output(device.as_deref(), queue, stop)
        })
    }

    /// Starts a playback whose output is opened by `open` on the playback thread. `open` returns
    /// the output rate, how long the device takes to play what it has buffered, and a guard that
    /// keeps the output alive.
    pub(crate) fn spawn<O>(chunks: mpsc::Receiver<Bytes>, open: O) -> Result<Self, AudioError>
    where
        O: FnOnce(Arc<PcmQueue>, Arc<StopSignal>) -> Result<Output, AudioError> + Send + 'static,
    {
        let stop = Arc::new(StopSignal::default());
        let queue = Arc::new(PcmQueue::default());
        let (done_tx, done) = watch::channel(None);
        let (opened_tx, opened) = std::sync::mpsc::sync_channel(1);
        let (q, s) = (Arc::clone(&queue), Arc::clone(&stop));
        thread::Builder::new()
            .name("jarvis-playback".into())
            .spawn(move || {
                let output = match open(Arc::clone(&q), Arc::clone(&s)) {
                    Ok(o) => {
                        let _ = opened_tx.send(Ok(()));
                        o
                    }
                    Err(e) => {
                        let _ = opened_tx.send(Err(e));
                        return;
                    }
                };
                let end = run(chunks, &s, &q, output.rate, output.tail);
                drop(output.guard);
                let _ = done_tx.send(Some(end));
            })
            .map_err(|e| AudioError::Device(e.to_string()))?;
        opened
            .recv()
            .map_err(|_| AudioError::Device("playback thread ended".into()))??;
        Ok(Self { stop, queue, done })
    }
}

impl Drop for Playback {
    fn drop(&mut self) {
        self.stop();
    }
}

/// An open output, as the playback thread sees it.
pub(crate) struct Output {
    pub rate: u32,
    pub tail: Duration,
    pub guard: Box<dyn Any>,
}

/// Decode, convert, queue, then wait for the device to play it out.
fn run(
    chunks: mpsc::Receiver<Bytes>,
    stop: &Arc<StopSignal>,
    queue: &PcmQueue,
    out_rate: u32,
    tail: Duration,
) -> PlaybackEnd {
    let mut convert = Converter::new(out_rate);
    queue.set_preroll(out_rate as usize / 10);
    let result = decode_mp3(chunks, Arc::clone(stop), |pcm, channels, rate| {
        let mono = convert.process(pcm, channels, rate);
        queue.push(mono, stop)
    });
    queue.finish();
    if queue.device_failed() {
        return PlaybackEnd::Failed(AudioError::Device("the output device failed".into()));
    }
    match result {
        Ok(DecodeEnd::Stopped) => PlaybackEnd::Stopped,
        Err(e) => PlaybackEnd::Failed(AudioError::Decode(e.0)),
        Ok(DecodeEnd::EndOfStream) => {
            if queue.wait_drained(stop) && queue.wait_tail(stop, tail) {
                PlaybackEnd::Finished
            } else if queue.device_failed() {
                PlaybackEnd::Failed(AudioError::Device("the output device failed".into()))
            } else {
                PlaybackEnd::Stopped
            }
        }
    }
}

/// Decoded audio to mono at the output rate.
pub(crate) struct Converter {
    out_rate: u32,
    resampler: Option<(u32, Resampler)>,
    mono: Vec<f32>,
    out: Vec<f32>,
}

impl Converter {
    pub(crate) fn new(out_rate: u32) -> Self {
        Self {
            out_rate,
            resampler: None,
            mono: Vec::new(),
            out: Vec::new(),
        }
    }

    pub(crate) fn process(&mut self, interleaved: &[f32], channels: usize, rate: u32) -> &[f32] {
        self.mono.clear();
        downmix(interleaved, channels, &mut self.mono);
        let resampler = match &mut self.resampler {
            Some((r, res)) if *r == rate => res,
            slot => &mut slot.insert((rate, Resampler::new(rate, self.out_rate))).1,
        };
        self.out.clear();
        resampler.process(&self.mono, &mut self.out);
        &self.out
    }
}

#[derive(Debug, Default)]
struct QueueState {
    samples: VecDeque<f32>,
    /// Samples to gather before the first one plays, so a slow start does not stutter.
    preroll: usize,
    playing: bool,
    input_done: bool,
    device_failed: bool,
}

/// Mono samples at the output rate, from the playback thread to the device callback.
#[derive(Debug, Default)]
pub struct PcmQueue {
    state: Mutex<QueueState>,
    changed: Condvar,
}

/// The most the decoder runs ahead of the speaker, in samples (about 4 s at 48 kHz).
const QUEUE_CAP: usize = 192_000;

impl PcmQueue {
    fn set_preroll(&self, samples: usize) {
        if let Ok(mut s) = self.state.lock() {
            s.preroll = samples;
        }
    }

    /// Queues samples, waiting while the queue is full. Returns `false` once stopped.
    fn push(&self, samples: &[f32], stop: &StopSignal) -> bool {
        let Ok(mut s) = self.state.lock() else {
            return false;
        };
        while s.samples.len() >= QUEUE_CAP && !stop.is_stopped() {
            s = match self.changed.wait(s) {
                Ok(s) => s,
                Err(_) => return false,
            };
        }
        if stop.is_stopped() {
            return false;
        }
        s.samples.extend(samples);
        if s.samples.len() >= s.preroll {
            s.playing = true;
        }
        true
    }

    /// No more input: play whatever is left, however short.
    fn finish(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.input_done = true;
            s.playing = true;
        }
        self.changed.notify_all();
    }

    /// The device reported a fatal error: stop, and say so in the outcome.
    pub(crate) fn fail(&self, stop: &StopSignal) {
        if let Ok(mut s) = self.state.lock() {
            s.device_failed = true;
        }
        stop.stop();
        self.wake();
    }

    fn device_failed(&self) -> bool {
        self.state.lock().map_or(true, |s| s.device_failed)
    }

    fn wake(&self) {
        // Taking the lock orders the wake after any waiter's check of the stop flag.
        drop(self.state.lock());
        self.changed.notify_all();
    }

    /// Waits until the callback has taken every sample. `false` if stopped first.
    fn wait_drained(&self, stop: &StopSignal) -> bool {
        let Ok(mut s) = self.state.lock() else {
            return false;
        };
        while !s.samples.is_empty() && !stop.is_stopped() {
            s = match self.changed.wait(s) {
                Ok(s) => s,
                Err(_) => return false,
            };
        }
        !stop.is_stopped()
    }

    /// Lets the device play what it has already taken. `false` if stopped first.
    fn wait_tail(&self, stop: &StopSignal, tail: Duration) -> bool {
        let Ok(s) = self.state.lock() else {
            return false;
        };
        let waited = self
            .changed
            .wait_timeout_while(s, tail, |_| !stop.is_stopped());
        drop(waited);
        !stop.is_stopped()
    }

    /// Fills one device buffer of `channels` interleaved channels. Silence when stopped, before
    /// the pre-roll has gathered, or when the decoder has fallen behind.
    pub(crate) fn fill<T>(&self, out: &mut [T], channels: usize, stop: &StopSignal)
    where
        T: Sample + FromSample<f32>,
    {
        let silence = T::EQUILIBRIUM;
        let channels = channels.max(1);
        let mut s = match self.state.lock() {
            Ok(s) if !stop.is_stopped() && s.playing => s,
            _ => {
                out.fill(silence);
                return;
            }
        };
        for frame in out.chunks_mut(channels) {
            let v = s.samples.pop_front().map_or(silence, T::from_sample);
            frame.fill(v);
        }
        drop(s);
        self.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Instant;

    const FIXTURE: &[u8] = include_bytes!("../tests/fixtures/tone-440hz-24k-mono.mp3");

    /// A fake device: a thread that drains the queue as fast as it can and counts samples.
    fn fake_output(
        rate: u32,
        played: Arc<AtomicUsize>,
    ) -> impl FnOnce(Arc<PcmQueue>, Arc<StopSignal>) -> Result<Output, AudioError> + Send + 'static
    {
        move |queue, stop| {
            let alive = Arc::new(());
            let weak = Arc::downgrade(&alive);
            thread::spawn(move || {
                let mut buf = vec![0.0f32; 960];
                while weak.upgrade().is_some() {
                    queue.fill(&mut buf, 2, &stop);
                    played.fetch_add(buf.iter().filter(|s| **s != 0.0).count(), Ordering::SeqCst);
                    thread::yield_now();
                }
            });
            Ok(Output {
                rate,
                tail: Duration::ZERO,
                guard: Box::new(alive),
            })
        }
    }

    #[tokio::test]
    async fn plays_to_the_end_and_reports_finished() {
        let (tx, rx) = mpsc::channel(64);
        let played = Arc::new(AtomicUsize::new(0));
        let pb = Playback::spawn(rx, fake_output(48_000, Arc::clone(&played))).unwrap();
        for chunk in FIXTURE.chunks(300) {
            tx.send(Bytes::copy_from_slice(chunk)).await.unwrap();
        }
        drop(tx);
        assert_eq!(pb.finished().await, PlaybackEnd::Finished);
        // 0.5 s of tone at 48 kHz, two channels; the encoder adds a little padding.
        let n = played.load(Ordering::SeqCst);
        assert!((24_000..=30_000).contains(&(n / 2)), "{n}");
    }

    #[tokio::test]
    async fn stop_while_waiting_for_bytes_ends_promptly() {
        let (tx, rx) = mpsc::channel(64);
        let pb = Playback::spawn(rx, fake_output(48_000, Arc::default())).unwrap();
        // Half the file, then the network stalls with the sender still open.
        tx.send(Bytes::copy_from_slice(&FIXTURE[..FIXTURE.len() / 2]))
            .await
            .unwrap();
        tokio::task::yield_now().await;
        let t = Instant::now();
        pb.stop();
        let end = tokio::time::timeout(Duration::from_secs(2), pb.finished())
            .await
            .unwrap();
        assert_eq!(end, PlaybackEnd::Stopped);
        assert!(
            t.elapsed() < Duration::from_millis(500),
            "{:?}",
            t.elapsed()
        );
        drop(tx);
    }

    #[tokio::test]
    async fn stop_before_any_bytes_ends_promptly() {
        let (_tx, rx) = mpsc::channel::<Bytes>(4);
        let pb = Playback::spawn(rx, fake_output(44_100, Arc::default())).unwrap();
        pb.stop();
        let end = tokio::time::timeout(Duration::from_secs(2), pb.finished())
            .await
            .unwrap();
        assert_eq!(end, PlaybackEnd::Stopped);
    }

    #[tokio::test]
    async fn garbage_fails_instead_of_hanging() {
        let (tx, rx) = mpsc::channel(4);
        let pb = Playback::spawn(rx, fake_output(48_000, Arc::default())).unwrap();
        tx.send(Bytes::from_static(&[0x42; 4096])).await.unwrap();
        drop(tx);
        let end = tokio::time::timeout(Duration::from_secs(5), pb.finished())
            .await
            .unwrap();
        assert!(
            matches!(end, PlaybackEnd::Failed(AudioError::Decode(_))),
            "{end:?}"
        );
    }

    #[tokio::test]
    async fn a_device_that_will_not_open_is_an_error_at_start() {
        let (_tx, rx) = mpsc::channel::<Bytes>(4);
        let err = Playback::spawn(rx, |_, _| Err(AudioError::NoDevice)).unwrap_err();
        assert_eq!(err, AudioError::NoDevice);
    }

    #[test]
    fn converter_makes_mono_at_the_output_rate() {
        let mut c = Converter::new(48_000);
        let stereo: Vec<f32> = (0..2400).flat_map(|_| [0.5, -0.5]).collect();
        let total: usize = (0..10).map(|_| c.process(&stereo, 2, 24_000).len()).sum();
        assert!((47_990..=48_000).contains(&total), "{total}");
        assert!(c.process(&stereo, 2, 24_000).iter().all(|s| s.abs() < 1e-6));
    }
}
