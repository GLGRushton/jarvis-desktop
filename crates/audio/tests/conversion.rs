//! Resampling, downmixing and framing, without a device.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::f32::consts::TAU;
use std::sync::Arc;

use jarvis_audio::capture::{CaptureCounters, CapturePipeline, Framer};
use jarvis_audio::resample::{downmix, to_i16, Resampler};
use jarvis_audio::{FRAME_SAMPLES, SAMPLE_RATE};
use tokio::sync::mpsc;

/// A small deterministic generator for chunk sizes.
struct Lcg(u64);

impl Lcg {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % n
    }
}

fn tone(freq: f32, rate: u32, seconds: f32, amp: f32) -> Vec<f32> {
    let n = (rate as f32 * seconds) as usize;
    (0..n)
        .map(|i| amp * (TAU * freq * i as f32 / rate as f32).sin())
        .collect()
}

/// The strength of `freq` in `x`, as an amplitude (Goertzel).
fn level(x: &[f32], freq: f32, rate: u32) -> f32 {
    let w = TAU * freq / rate as f32;
    let (mut s1, mut s2) = (0.0f32, 0.0f32);
    for &v in x {
        let s = v + 2.0 * w.cos() * s1 - s2;
        s2 = s1;
        s1 = s;
    }
    let power = s1 * s1 + s2 * s2 - 2.0 * w.cos() * s1 * s2;
    2.0 * power.sqrt() / x.len() as f32
}

fn resample_chunked(x: &[f32], from: u32, to: u32, rng: &mut Lcg, max: usize) -> Vec<f32> {
    let mut r = Resampler::new(from, to);
    let mut out = Vec::new();
    let mut rest = x;
    while !rest.is_empty() {
        let n = (1 + rng.below(max)).min(rest.len());
        r.process(&rest[..n], &mut out);
        rest = &rest[n..];
    }
    out
}

const RATES: [u32; 6] = [8_000, 16_000, 22_050, 44_100, 48_000, 96_000];

#[test]
fn tones_keep_their_frequency() {
    for from in RATES {
        let x = tone(1_000.0, from, 1.0, 0.5);
        let mut out = Vec::new();
        Resampler::new(from, SAMPLE_RATE).process(&x, &mut out);
        // Skip the filter's start-up.
        let y = &out[200..];
        let on = level(y, 1_000.0, SAMPLE_RATE);
        assert!((0.45..0.55).contains(&on), "{from} Hz: 1 kHz at {on}");
        for off in [500.0, 1_500.0, 3_000.0] {
            let l = level(y, off, SAMPLE_RATE);
            assert!(l < 0.01, "{from} Hz: {off} Hz leaked at {l}");
        }
    }
}

#[test]
fn tones_above_the_new_band_are_filtered_not_folded() {
    // 12 kHz at 48 kHz would alias to 4 kHz at 16 kHz without the low-pass.
    let x = tone(12_000.0, 48_000, 1.0, 0.5);
    let mut out = Vec::new();
    Resampler::new(48_000, SAMPLE_RATE).process(&x, &mut out);
    let alias = level(&out[200..], 4_000.0, SAMPLE_RATE);
    assert!(alias < 0.005, "alias at {alias}");
}

#[test]
fn lengths_are_exact_and_independent_of_chunking() {
    let mut rng = Lcg(7);
    for from in RATES {
        let x = tone(440.0, from, 3.0, 0.3);
        let mut whole = Vec::new();
        Resampler::new(from, SAMPLE_RATE).process(&x, &mut whole);
        for max in [1, 7, 480, 4_096] {
            let chunked = resample_chunked(&x, from, SAMPLE_RATE, &mut rng, max);
            // Bit-for-bit: no clicks, no drift at chunk boundaries.
            assert_eq!(chunked, whole, "{from} Hz, chunks up to {max}");
        }
        let expected = x.len() as f64 * f64::from(SAMPLE_RATE) / f64::from(from);
        assert!(
            (whole.len() as f64 - expected).abs() <= 2.0,
            "{from} Hz: {} for {expected}",
            whole.len()
        );
    }
}

#[test]
fn no_clicks_at_chunk_boundaries() {
    let x = tone(440.0, 44_100, 2.0, 0.8);
    let y = resample_chunked(&x, 44_100, SAMPLE_RATE, &mut Lcg(3), 300);
    // A 440 Hz tone of 0.8 moves at most 0.8 * 2 pi * 440 / 16000 per sample.
    let limit = 0.8 * TAU * 440.0 / SAMPLE_RATE as f32 * 1.1;
    let worst = y[100..]
        .windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0, f32::max);
    assert!(worst < limit, "jump of {worst}");
}

#[test]
fn upsampling_keeps_the_tone_too() {
    let x = tone(440.0, 24_000, 1.0, 0.5);
    let mut out = Vec::new();
    Resampler::new(24_000, 48_000).process(&x, &mut out);
    assert!((out.len() as i64 - 48_000).abs() <= 2);
    let l = level(&out, 440.0, 48_000);
    assert!((0.45..0.55).contains(&l), "{l}");
}

#[test]
fn downmix_averages_any_format() {
    let mut out = Vec::new();
    downmix(&[0.5f32, -0.5, 1.0, 0.0], 2, &mut out);
    assert_eq!(out, [0.0, 0.5]);

    out.clear();
    downmix(&[i16::MAX, i16::MAX, 0, 0, 0, 0], 3, &mut out);
    assert!((out[0] - 2.0 / 3.0).abs() < 1e-3 && out[1] == 0.0);

    out.clear();
    downmix(&[u16::MAX, 32_768u16], 1, &mut out);
    assert!(
        (out[0] - 1.0).abs() < 1e-3 && out[1].abs() < 1e-3,
        "{out:?}"
    );

    out.clear();
    downmix(&[1.0f32, 1.0, 1.0], 2, &mut out); // the trailing half frame is ignored
    assert_eq!(out, [1.0]);
}

#[test]
fn quantising_clips() {
    assert_eq!(to_i16(0.0), 0);
    assert_eq!(to_i16(1.0), i16::MAX);
    assert_eq!(to_i16(4.0), i16::MAX);
    assert_eq!(to_i16(-4.0), -i16::MAX);
}

#[test]
fn framer_cuts_exact_frames_across_any_callback_sizes() {
    let mut rng = Lcg(11);
    let input: Vec<i16> = (0..50_000).map(|i| (i % 30_000) as i16).collect();
    let mut framer = Framer::default();
    let mut frames = Vec::new();
    let mut rest = &input[..];
    while !rest.is_empty() {
        let n = (rng.below(1_500)).min(rest.len());
        framer.push(&rest[..n], |f| frames.push(f));
        rest = &rest[n..];
    }
    assert!(frames.iter().all(|f| f.len() == FRAME_SAMPLES));
    assert_eq!(frames.len(), input.len() / FRAME_SAMPLES);
    assert_eq!(framer.pending(), input.len() % FRAME_SAMPLES);
    assert_eq!(frames.concat(), input[..frames.len() * FRAME_SAMPLES]);
}

#[test]
fn pipeline_turns_stereo_48k_f32_into_16k_frames() {
    let (tx, mut rx) = mpsc::channel(1_000);
    let counters = Arc::new(CaptureCounters::default());
    let mut p = CapturePipeline::new(48_000, 2, tx, Arc::clone(&counters));
    let mono = tone(1_000.0, 48_000, 1.0, 0.5);
    let stereo: Vec<f32> = mono.iter().flat_map(|&s| [s, s]).collect();
    let mut rng = Lcg(5);
    let mut rest = &stereo[..];
    while !rest.is_empty() {
        // Callbacks carry whole frames of two samples.
        let n = (2 * (1 + rng.below(600))).min(rest.len());
        p.push(&rest[..n]);
        rest = &rest[n..];
    }
    let mut frames = Vec::new();
    while let Ok(f) = rx.try_recv() {
        frames.push(f);
    }
    assert_eq!(frames.len(), 50); // One second is exactly 50 frames.
    assert!(frames.iter().all(|f| f.len() == FRAME_SAMPLES));
    let pcm: Vec<f32> = frames
        .concat()
        .iter()
        .map(|&s| f32::from(s) / 32_767.0)
        .collect();
    let l = level(&pcm[200..], 1_000.0, SAMPLE_RATE);
    assert!((0.45..0.55).contains(&l), "{l}");
    assert_eq!(counters.stats().frames_sent, 50);
    assert_eq!(counters.stats().frames_dropped, 0);
}

#[test]
fn a_full_channel_drops_and_counts_and_a_closed_one_stops() {
    let (tx, mut rx) = mpsc::channel(2);
    let counters = Arc::new(CaptureCounters::default());
    let mut p = CapturePipeline::new(16_000, 1, tx, Arc::clone(&counters));
    p.push(&vec![0i16; FRAME_SAMPLES * 5]);
    let s = counters.stats();
    assert_eq!((s.frames_sent, s.frames_dropped), (2, 3));
    rx.close();
    while rx.try_recv().is_ok() {}
    p.push(&vec![0i16; FRAME_SAMPLES]);
    assert!(p.is_closed());
}
