//! Pure sample-rate and channel conversion. No device, no allocation in the steady state.
//!
//! [`Resampler`] is a streaming linear interpolator. When it lowers the rate it first runs a
//! windowed-sinc low-pass filter, so a 48 kHz microphone does not fold everything above 8 kHz back
//! into the speech band. Positions are kept as exact integer ratios, so the number of samples out
//! depends only on the number in, never on how the input was split into calls, and the output of
//! many small calls is bit-for-bit the output of one big call (no clicks at chunk boundaries).

use cpal::{FromSample, Sample};

/// Filter length when lowering the rate. 48 taps cost about 2.3 M multiply-adds a second at 48 kHz.
const TAPS: usize = 48;

/// Streaming mono resampler from `from` Hz to `to` Hz.
#[derive(Debug, Clone)]
pub struct Resampler {
    /// Input step per output sample, as `num / den` (the rates over their gcd).
    num: u64,
    den: u64,
    filter: Option<LowPass>,
    /// The last input sample of the previous call (global index `consumed - 1`).
    prev: f32,
    /// Input samples seen so far.
    consumed: u64,
    /// Output samples produced so far.
    produced: u64,
    scratch: Vec<f32>,
}

impl Resampler {
    /// A resampler from `from` Hz to `to` Hz. Rates of zero are treated as 1 Hz.
    pub fn new(from: u32, to: u32) -> Self {
        let (from, to) = (u64::from(from.max(1)), u64::from(to.max(1)));
        let g = gcd(from, to);
        let filter = (to < from).then(|| LowPass::new(0.45 * to as f64 / from as f64));
        Self {
            num: from / g,
            den: to / g,
            filter,
            prev: 0.0,
            consumed: 0,
            produced: 0,
            scratch: Vec::new(),
        }
    }

    /// True when the rates are equal and samples pass through untouched.
    pub fn is_identity(&self) -> bool {
        self.num == self.den
    }

    /// Resamples `input`, appending to `out`.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.is_identity() {
            out.extend_from_slice(input);
            return;
        }
        let mut scratch = std::mem::take(&mut self.scratch);
        let samples: &[f32] = match &mut self.filter {
            Some(f) => {
                scratch.clear();
                f.process(input, &mut scratch);
                &scratch
            }
            None => input,
        };
        let base = self.consumed;
        let end = base + samples.len() as u64;
        let at = |i: u64, prev: f32| -> f32 {
            if i < base {
                prev
            } else {
                samples[(i - base) as usize]
            }
        };
        loop {
            let pos = self.produced * self.num;
            let i = pos / self.den;
            if i + 1 >= end {
                break;
            }
            let frac = (pos % self.den) as f32 / self.den as f32;
            let a = at(i, self.prev);
            let b = at(i + 1, self.prev);
            out.push(a + (b - a) * frac);
            self.produced += 1;
        }
        if let Some(&last) = samples.last() {
            self.prev = last;
        }
        self.consumed = end;
        self.scratch = scratch;
    }
}

/// Windowed-sinc (Blackman) FIR low-pass with its history kept between calls.
#[derive(Debug, Clone)]
struct LowPass {
    taps: Vec<f32>,
    /// The last `TAPS - 1` inputs, oldest first, followed by the current call's input.
    line: Vec<f32>,
}

impl LowPass {
    /// `cutoff` is in cycles per input sample (0 to 0.5).
    fn new(cutoff: f64) -> Self {
        let m = (TAPS - 1) as f64;
        let mut taps: Vec<f64> = (0..TAPS)
            .map(|n| {
                let x = n as f64 - m / 2.0;
                let sinc = if x == 0.0 {
                    2.0 * cutoff
                } else {
                    (2.0 * std::f64::consts::PI * cutoff * x).sin() / (std::f64::consts::PI * x)
                };
                let w = 2.0 * std::f64::consts::PI * n as f64 / m;
                sinc * (0.42 - 0.5 * w.cos() + 0.08 * (2.0 * w).cos())
            })
            .collect();
        let sum: f64 = taps.iter().sum();
        taps.iter_mut().for_each(|t| *t /= sum);
        Self {
            taps: taps.into_iter().map(|t| t as f32).collect(),
            line: vec![0.0; TAPS - 1],
        }
    }

    fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        self.line.extend_from_slice(input);
        out.extend(self.line.windows(TAPS).map(|w| {
            w.iter()
                .zip(self.taps.iter().rev())
                .map(|(x, t)| x * t)
                .sum::<f32>()
        }));
        let keep = self.line.len() - (TAPS - 1);
        self.line.drain(..keep);
    }
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// Averages interleaved frames of `channels` samples into mono f32, appending to `out`. A trailing
/// partial frame is ignored. Works for any sample format cpal offers.
pub fn downmix<T>(interleaved: &[T], channels: usize, out: &mut Vec<f32>)
where
    T: Sample,
    f32: FromSample<T>,
{
    let channels = channels.max(1);
    if channels == 1 {
        out.extend(interleaved.iter().map(|s| s.to_sample::<f32>()));
        return;
    }
    let scale = 1.0 / channels as f32;
    out.extend(
        interleaved
            .chunks_exact(channels)
            .map(|f| f.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() * scale),
    );
}

/// Converts a sample in -1.0..=1.0 to 16-bit PCM, clipping anything outside.
pub fn to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16
}
