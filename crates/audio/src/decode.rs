//! Progressive MP3 decoding: bytes arrive in chunks from the app's HTTP fetch and are decoded as
//! soon as enough has arrived, from a source that cannot seek.

use std::future::Future;
use std::io::{self, Read};
use std::pin::pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};
use std::thread::{self, Thread};

use bytes::Bytes;
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::{MediaSourceStream, ReadOnlySource};
use symphonia::core::meta::MetadataOptions;
use tokio::sync::mpsc::Receiver;
use tokio::sync::Notify;

/// Asks a playback to stop; wakes anything waiting for bytes.
#[derive(Debug, Default)]
pub struct StopSignal {
    stopped: AtomicBool,
    notify: Notify,
}

impl StopSignal {
    /// Raises the signal. Idempotent.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        // `notify_one` keeps a permit if nobody is waiting yet, so the wake is never lost.
        self.notify.notify_one();
    }

    /// True once [`StopSignal::stop`] has been called.
    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

/// The marker error the reader returns when stopped. Not `Interrupted`: symphonia retries those.
#[derive(Debug)]
struct Stopped;

impl std::fmt::Display for Stopped {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("playback stopped")
    }
}

impl std::error::Error for Stopped {}

/// A blocking [`Read`] over a tokio channel of byte chunks. The sender closing is end of file.
/// Needs no runtime: it waits with a small park-based executor on the decoding thread.
pub struct ChunkReader {
    // `Mutex` only to make the reader `Sync`, which symphonia's `ReadOnlySource` asks for.
    chunks: Mutex<Receiver<Bytes>>,
    current: Bytes,
    stop: Arc<StopSignal>,
}

impl ChunkReader {
    /// A reader over `chunks` that gives up when `stop` is raised.
    pub fn new(chunks: Receiver<Bytes>, stop: Arc<StopSignal>) -> Self {
        Self {
            chunks: Mutex::new(chunks),
            current: Bytes::new(),
            stop,
        }
    }

    fn next_chunk(&mut self) -> io::Result<Option<Bytes>> {
        let stop = Arc::clone(&self.stop);
        let mut chunks = self
            .chunks
            .lock()
            .map_err(|_| io::Error::other("chunk channel poisoned"))?;
        let mut recv = pin!(chunks.recv());
        let mut stopped = pin!(stop.notify.notified());
        let got = block_on(std::future::poll_fn(|cx| {
            if stop.is_stopped() {
                return Poll::Ready(Err(io::Error::other(Stopped)));
            }
            if let Poll::Ready(v) = recv.as_mut().poll(cx) {
                return Poll::Ready(Ok(v));
            }
            if stopped.as_mut().poll(cx).is_ready() {
                return Poll::Ready(Err(io::Error::other(Stopped)));
            }
            Poll::Pending
        }));
        got
    }
}

impl Read for ChunkReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.stop.is_stopped() {
            return Err(io::Error::other(Stopped));
        }
        while self.current.is_empty() {
            match self.next_chunk()? {
                Some(chunk) => self.current = chunk,
                None => return Ok(0),
            }
        }
        let n = buf.len().min(self.current.len());
        buf[..n].copy_from_slice(&self.current.split_to(n));
        Ok(n)
    }
}

struct ThreadWaker(Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

/// Runs a future to completion on this thread, parking between polls.
fn block_on<F: Future>(fut: F) -> F::Output {
    let mut fut = pin!(fut);
    let waker = Waker::from(Arc::new(ThreadWaker(thread::current())));
    let mut cx = Context::from_waker(&waker);
    loop {
        if let Poll::Ready(v) = fut.as_mut().poll(&mut cx) {
            return v;
        }
        thread::park();
    }
}

/// How decoding ended without an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeEnd {
    /// The sender closed and every packet was decoded.
    EndOfStream,
    /// The stop signal was raised.
    Stopped,
}

/// Decoding failed: no audio track, not MP3, or a broken stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodeError(pub String);

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "could not decode the reply audio: {}", self.0)
    }
}

impl std::error::Error for DecodeError {}

fn is_stopped(e: &SymError, stop: &StopSignal) -> bool {
    stop.is_stopped()
        || matches!(e, SymError::IoError(io) if io.get_ref().is_some_and(|i| i.is::<Stopped>()))
}

/// Decodes MP3 from `chunks` as they arrive, calling `on_pcm(interleaved, channels, rate)` for
/// every decoded packet. `on_pcm` returns `false` to stop. Blocks: run it on its own thread.
pub fn decode_mp3(
    chunks: Receiver<Bytes>,
    stop: Arc<StopSignal>,
    mut on_pcm: impl FnMut(&[f32], usize, u32) -> bool,
) -> Result<DecodeEnd, DecodeError> {
    let reader = ChunkReader::new(chunks, Arc::clone(&stop));
    let mss = MediaSourceStream::new(Box::new(ReadOnlySource::new(reader)), Default::default());
    let mut hint = Hint::new();
    hint.with_extension("mp3").mime_type("audio/mpeg");
    let mut format = match symphonia::default::get_probe().probe(
        &hint,
        mss,
        FormatOptions::default(),
        MetadataOptions::default(),
    ) {
        Ok(f) => f,
        Err(e) if is_stopped(&e, &stop) => return Ok(DecodeEnd::Stopped),
        Err(e) => return Err(DecodeError(e.to_string())),
    };
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| DecodeError("no audio track".into()))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| DecodeError("no audio parameters".into()))?;
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .map_err(|e| DecodeError(e.to_string()))?;

    let mut pcm: Vec<f32> = Vec::new();
    loop {
        if stop.is_stopped() {
            return Ok(DecodeEnd::Stopped);
        }
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => return Ok(DecodeEnd::EndOfStream),
            Err(e) if is_stopped(&e, &stop) => return Ok(DecodeEnd::Stopped),
            // A stream cut mid-frame (the fetch ended early) is the end, not a failure.
            Err(SymError::IoError(e)) if e.kind() == io::ErrorKind::UnexpectedEof => {
                return Ok(DecodeEnd::EndOfStream)
            }
            Err(e) => return Err(DecodeError(e.to_string())),
        };
        if packet.track_id != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(buf) => {
                let channels = buf.spec().channels().count().max(1);
                let rate = buf.spec().rate();
                pcm.resize(buf.samples_interleaved(), 0.0);
                buf.copy_to_slice_interleaved(&mut pcm);
                if !on_pcm(&pcm, channels, rate) {
                    return Ok(DecodeEnd::Stopped);
                }
            }
            // One damaged frame is skipped, as players do.
            Err(SymError::DecodeError(_)) => continue,
            Err(e) if is_stopped(&e, &stop) => return Ok(DecodeEnd::Stopped),
            Err(e) => return Err(DecodeError(e.to_string())),
        }
    }
}
