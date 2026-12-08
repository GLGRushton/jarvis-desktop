//! The progressive MP3 decoder, fed from a channel in small, uneven chunks.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use bytes::Bytes;
use jarvis_audio::decode::{decode_mp3, DecodeEnd, StopSignal};
use tokio::sync::mpsc;

const FIXTURE: &[u8] = include_bytes!("fixtures/tone-440hz-24k-mono.mp3");

/// Decodes `chunks` on a thread and returns the PCM, its format and how it ended.
fn decode_chunks(chunks: Vec<Bytes>) -> (Vec<f32>, usize, u32, DecodeEnd) {
    let (tx, rx) = mpsc::channel(4);
    let decoder = thread::spawn(move || {
        let mut pcm = Vec::new();
        let mut format = (0, 0);
        let end = decode_mp3(rx, Arc::default(), |p, ch, rate| {
            pcm.extend_from_slice(p);
            format = (ch, rate);
            true
        })
        .unwrap();
        (pcm, format.0, format.1, end)
    });
    // A plain thread playing the network; `blocking_send` waits while the decoder catches up.
    for c in chunks {
        tx.blocking_send(c).unwrap();
    }
    drop(tx);
    decoder.join().unwrap()
}

fn uneven_chunks(data: &[u8], seed: u64) -> Vec<Bytes> {
    let mut state = seed;
    let mut out = Vec::new();
    let mut rest = data;
    while !rest.is_empty() {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let n = (1 + (state >> 33) as usize % 97).min(rest.len());
        out.push(Bytes::copy_from_slice(&rest[..n]));
        rest = &rest[n..];
    }
    out
}

#[test]
fn small_random_chunks_decode_to_the_same_pcm_as_the_whole_file() {
    let (whole, ch, rate, end) = decode_chunks(vec![Bytes::from_static(FIXTURE)]);
    assert_eq!((ch, rate, end), (1, 24_000, DecodeEnd::EndOfStream));
    // Half a second, plus the encoder's padding.
    assert!((12_000..=14_500).contains(&whole.len()), "{}", whole.len());
    let peak = whole.iter().fold(0.0f32, |m, s| m.max(s.abs()));
    assert!(peak > 0.05, "the tone is there ({peak})");

    for seed in [1, 2, 3] {
        let (pcm, ..) = decode_chunks(uneven_chunks(FIXTURE, seed));
        assert_eq!(pcm, whole, "seed {seed}");
    }
    let bytewise = FIXTURE
        .iter()
        .map(|b| Bytes::copy_from_slice(&[*b]))
        .collect();
    assert_eq!(decode_chunks(bytewise).0, whole);
}

#[test]
fn the_tone_is_440_hz() {
    let (pcm, ..) = decode_chunks(vec![Bytes::from_static(FIXTURE)]);
    let mid = &pcm[2_000..10_000];
    let crossings = mid.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
    let hz = crossings as f32 / (mid.len() as f32 / 24_000.0);
    assert!((430.0..450.0).contains(&hz), "{hz}");
}

#[test]
fn audio_is_delivered_before_the_stream_ends() {
    let (tx, rx) = mpsc::channel(4);
    let (got_tx, got_rx) = std::sync::mpsc::channel();
    let decoder = thread::spawn(move || {
        decode_mp3(rx, Arc::default(), |p, _, _| {
            let _ = got_tx.send(p.len());
            true
        })
    });
    // Most of the file, with the sender still open: PCM must flow anyway.
    tx.blocking_send(Bytes::copy_from_slice(&FIXTURE[..FIXTURE.len() * 3 / 4]))
        .unwrap();
    let first = got_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(first > 0);
    drop(tx);
    assert_eq!(decoder.join().unwrap().unwrap(), DecodeEnd::EndOfStream);
}

#[test]
fn stop_while_waiting_for_bytes_returns_promptly() {
    let (tx, rx) = mpsc::channel(4);
    let stop = Arc::new(StopSignal::default());
    let s = Arc::clone(&stop);
    let (got_tx, got_rx) = std::sync::mpsc::channel();
    let decoder = thread::spawn(move || {
        decode_mp3(rx, s, |_, _, _| {
            let _ = got_tx.send(());
            true
        })
    });
    tx.blocking_send(Bytes::copy_from_slice(&FIXTURE[..FIXTURE.len() / 2]))
        .unwrap();
    // Audio has come out, so the decoder is working through the half and then waits for more.
    got_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let t = Instant::now();
    stop.stop();
    assert_eq!(decoder.join().unwrap().unwrap(), DecodeEnd::Stopped);
    assert!(
        t.elapsed() < Duration::from_millis(200),
        "{:?}",
        t.elapsed()
    );
    drop(tx);
}

#[test]
fn a_cut_stream_ends_cleanly_with_what_arrived() {
    let (pcm, _, _, end) = decode_chunks(vec![Bytes::copy_from_slice(
        &FIXTURE[..FIXTURE.len() / 2 + 37],
    )]);
    assert_eq!(end, DecodeEnd::EndOfStream);
    assert!(!pcm.is_empty());
}

#[test]
fn nothing_at_all_is_an_error() {
    let (tx, rx) = mpsc::channel::<Bytes>(1);
    drop(tx);
    assert!(decode_mp3(rx, Arc::default(), |_, _, _| true).is_err());
}
