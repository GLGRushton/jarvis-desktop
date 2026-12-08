//! The real "hey jarvis" model behind the gate. These tests need the model files, which are not
//! in the repository (see `src/models.rs`): run `scripts/fetch-wake-models.sh`, or point
//! `JARVIS_WAKE_MODELS` at a directory holding them. Without them each test prints a note and
//! passes.
//!
//! No recording of anyone's voice is used. The negatives are generated here; the positive sample
//! is rule-based formant synthesis (espeak-ng), see `tests/fixtures/README.md`.

#![allow(clippy::expect_used, clippy::unwrap_used)] // Tests may panic on a broken fixture.

use std::cell::RefCell;
use std::f32::consts::PI;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use jarvis_wake::{
    models, AudioSink, Detector, DetectorConfig, GateConfig, GateEvent, HeyJarvisModel,
    IndicatorState, OpenWakeWord, SinkClosed, WakeGate, CHUNK_SAMPLES, SAMPLE_RATE,
};

const RATE: f32 = SAMPLE_RATE as f32;

fn model_dir() -> Option<PathBuf> {
    let dir = std::env::var_os("JARVIS_WAKE_MODELS")
        .map(PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("models"));
    let missing = models::missing_or_wrong(&dir);
    if missing.is_empty() {
        Some(dir)
    } else {
        println!(
            "SKIPPED: wake word models not found or not the pinned ones in {}; \
             run scripts/fetch-wake-models.sh to run this test",
            dir.display()
        );
        None
    }
}

#[derive(Clone, Default)]
struct CountingSink(Rc<RefCell<usize>>);

impl AudioSink for CountingSink {
    fn send(&mut self, samples: &[i16]) -> Result<(), SinkClosed> {
        *self.0.borrow_mut() += samples.len();
        Ok(())
    }
}

struct Outcome {
    detections: Vec<usize>,
    sent: usize,
    max_score: f32,
}

/// Plays audio through a gate in 20 ms frames (cpal-like sizes, not chunk-aligned), opening a
/// stream at once on any detection so that any leaked audio is counted.
fn play(gate: &mut WakeGate<OpenWakeWord, CountingSink>, audio: &[i16]) -> Outcome {
    gate.disable();
    gate.enable();
    let sink = CountingSink::default();
    let mut outcome = Outcome {
        detections: Vec::new(),
        sent: 0,
        max_score: 0.0,
    };
    let mut position = 0;
    for frame in audio.chunks(320) {
        position += frame.len();
        match gate.push(frame) {
            Ok(GateEvent::Detected(_)) => {
                outcome.detections.push(position);
                assert!(gate.begin_stream(sink.clone()).is_ok());
            }
            Ok(_) => {}
            Err(e) => panic!("detector failed: {e}"),
        }
        if gate.state() == IndicatorState::Listening {
            outcome.max_score = outcome.max_score.max(gate.detector_mut().last_score());
        }
    }
    outcome.sent = *sink.0.borrow();
    outcome
}

fn load_gate(dir: &Path) -> WakeGate<OpenWakeWord, CountingSink> {
    let detector = OpenWakeWord::load(dir, DetectorConfig::default()).expect("models load");
    WakeGate::new(detector, GateConfig::default())
}

/// A small deterministic generator (xorshift), so the negatives are the same on every run.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    /// Uniform in [-1, 1).
    fn uniform(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 23) as f32 - 1.0
    }
}

fn samples(seconds: f32) -> usize {
    (seconds * RATE) as usize
}

fn to_i16(signal: impl IntoIterator<Item = f32>, peak: f32) -> Vec<i16> {
    signal
        .into_iter()
        .map(|x| (x * peak).clamp(-32_768.0, 32_767.0) as i16)
        .collect()
}

fn white(rng: &mut Rng, n: usize) -> Vec<f32> {
    (0..n).map(|_| rng.uniform()).collect()
}

/// Pink noise, Paul Kellet's economy filter.
fn pink(rng: &mut Rng, n: usize) -> Vec<f32> {
    let (mut b0, mut b1, mut b2) = (0.0, 0.0, 0.0);
    (0..n)
        .map(|_| {
            let w = rng.uniform();
            b0 = 0.99765 * b0 + w * 0.0990460;
            b1 = 0.96300 * b1 + w * 0.2965164;
            b2 = 0.57000 * b2 + w * 1.0526913;
            (b0 + b1 + b2 + w * 0.1848) * 0.25
        })
        .collect()
}

fn brown(rng: &mut Rng, n: usize) -> Vec<f32> {
    let mut x = 0.0f32;
    (0..n)
        .map(|_| {
            x = (x * 0.998 + rng.uniform() * 0.05).clamp(-1.0, 1.0);
            x
        })
        .collect()
}

fn tones(freqs: &[f32], n: usize) -> Vec<f32> {
    let k = freqs.len() as f32;
    (0..n)
        .map(|i| {
            freqs
                .iter()
                .map(|f| (2.0 * PI * f * i as f32 / RATE).sin())
                .sum::<f32>()
                / k
        })
        .collect()
}

/// Repeated sweeps from `from` to `to` Hz, each `period` seconds long.
fn chirps(from: f32, to: f32, period: f32, n: usize) -> Vec<f32> {
    let len = samples(period);
    let mut phase = 0.0f32;
    (0..n)
        .map(|i| {
            let t = (i % len) as f32 / len as f32;
            let f = from * (to / from).powf(t);
            phase = (phase + 2.0 * PI * f / RATE) % (2.0 * PI);
            phase.sin()
        })
        .collect()
}

fn square(freq: f32, n: usize) -> Vec<f32> {
    tones(&[freq], n).into_iter().map(|x| x.signum()).collect()
}

/// Sparse clicks, like a keyboard.
fn clicks(rng: &mut Rng, n: usize) -> Vec<f32> {
    let mut out = vec![0.0; n];
    let mut i = 0;
    while i < n {
        for (k, slot) in out[i..].iter_mut().take(200).enumerate() {
            *slot = rng.uniform() * (-(k as f32) / 30.0).exp();
        }
        i += samples(0.08) + (rng.next() % samples(0.25) as u64) as usize;
    }
    out
}

/// Speech-like sound with no speech in it: a glottal pulse train with a wandering pitch, through
/// two formant resonators that move between vowel targets, with a syllable-rate envelope and
/// noise bursts for consonants. It has the spectral and temporal shape of talk but no words.
fn babble(rng: &mut Rng, n: usize, base_pitch: f32) -> Vec<f32> {
    const VOWELS: [(f32, f32); 6] = [
        (730.0, 1090.0),
        (270.0, 2290.0),
        (530.0, 1840.0),
        (300.0, 870.0),
        (640.0, 1190.0),
        (390.0, 1990.0),
    ];
    struct Resonator {
        y1: f32,
        y2: f32,
    }
    impl Resonator {
        fn step(&mut self, x: f32, freq: f32, bandwidth: f32) -> f32 {
            let r = (-PI * bandwidth / RATE).exp();
            let a1 = 2.0 * r * (2.0 * PI * freq / RATE).cos();
            let a2 = -r * r;
            let y = (1.0 - r) * x + a1 * self.y1 + a2 * self.y2;
            self.y2 = self.y1;
            self.y1 = y;
            y
        }
    }
    let (mut f1, mut f2) = VOWELS[0];
    let mut target = VOWELS[0];
    let mut r1 = Resonator { y1: 0.0, y2: 0.0 };
    let mut r2 = Resonator { y1: 0.0, y2: 0.0 };
    let mut phase = 0.0f32;
    let mut syllable_left = 0usize;
    let mut syllable_len = 1usize;
    let mut voiced = true;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        if syllable_left == 0 {
            syllable_len = samples(0.12) + (rng.next() % samples(0.18) as u64) as usize;
            syllable_left = syllable_len;
            target = VOWELS[(rng.next() % VOWELS.len() as u64) as usize];
            voiced = rng.next() % 5 != 0;
        }
        syllable_left -= 1;
        f1 += (target.0 - f1) * 0.002;
        f2 += (target.1 - f2) * 0.002;
        let t = i as f32 / RATE;
        let pitch = base_pitch
            * (1.0 + 0.15 * (2.0 * PI * 0.7 * t).sin() + 0.05 * (2.0 * PI * 3.1 * t).sin());
        phase += pitch / RATE;
        let source = if voiced {
            if phase >= 1.0 {
                phase -= 1.0;
                1.0
            } else {
                0.0
            }
        } else {
            rng.uniform() * 0.3
        };
        let y = r1.step(source, f1, 90.0) + 0.6 * r2.step(source, f2, 120.0);
        let progress = 1.0 - syllable_left as f32 / syllable_len as f32;
        let envelope = (PI * progress).sin().powf(0.6);
        out.push(y * envelope);
    }
    let peak = out.iter().fold(0.0f32, |m, x| m.max(x.abs())).max(1e-6);
    out.iter().map(|x| x / peak).collect()
}

fn mix(a: &[f32], b: &[f32], gain_b: f32) -> Vec<f32> {
    a.iter()
        .zip(b)
        .map(|(x, y)| (x + gain_b * y) / (1.0 + gain_b))
        .collect()
}

/// The synthetic false-positive set: name and audio.
fn negatives() -> Vec<(&'static str, Vec<i16>)> {
    let n = samples(6.0);
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let speechy_low = babble(&mut rng, n, 110.0);
    let speechy_high = babble(&mut rng, n, 210.0);
    let room = pink(&mut rng, n);
    vec![
        ("silence", vec![0; n]),
        ("dither", to_i16(white(&mut rng, n), 3.0)),
        ("white noise, quiet", to_i16(white(&mut rng, n), 500.0)),
        ("white noise, loud", to_i16(white(&mut rng, n), 20_000.0)),
        ("pink noise", to_i16(pink(&mut rng, n), 12_000.0)),
        ("brown noise", to_i16(brown(&mut rng, n), 12_000.0)),
        (
            "mains hum 50 Hz",
            to_i16(tones(&[50.0, 100.0, 150.0], n), 8_000.0),
        ),
        ("tone 440 Hz", to_i16(tones(&[440.0], n), 10_000.0)),
        ("tone 1 kHz", to_i16(tones(&[1_000.0], n), 10_000.0)),
        ("tone 3 kHz", to_i16(tones(&[3_000.0], n), 10_000.0)),
        (
            "dial chord",
            to_i16(tones(&[697.0, 1_209.0, 350.0, 440.0], n), 12_000.0),
        ),
        ("square 200 Hz", to_i16(square(200.0, n), 6_000.0)),
        (
            "chirps up",
            to_i16(chirps(100.0, 6_000.0, 1.5, n), 10_000.0),
        ),
        (
            "chirps down",
            to_i16(chirps(4_000.0, 150.0, 0.7, n), 10_000.0),
        ),
        ("clicks", to_i16(clicks(&mut rng, n), 15_000.0)),
        ("babble, low voice", to_i16(speechy_low.clone(), 14_000.0)),
        ("babble, high voice", to_i16(speechy_high.clone(), 14_000.0)),
        (
            "two babblers",
            to_i16(mix(&speechy_low, &speechy_high, 0.8), 16_000.0),
        ),
        (
            "babble in a noisy room",
            to_i16(mix(&speechy_low, &room, 0.5), 14_000.0),
        ),
    ]
}

#[test]
fn synthetic_false_positive_set_never_fires_or_sends() {
    let Some(dir) = model_dir() else { return };
    let mut gate = load_gate(&dir);
    let mut failures = Vec::new();
    for (name, audio) in negatives() {
        let outcome = play(&mut gate, &audio);
        println!("{name:>24}: max score {:.4}", outcome.max_score);
        if !outcome.detections.is_empty() || outcome.sent != 0 {
            failures.push(format!(
                "{name}: {} detections, {} samples sent",
                outcome.detections.len(),
                outcome.sent
            ));
        }
    }
    assert!(failures.is_empty(), "false positives: {failures:?}");
}

fn read_wav(path: &Path) -> Vec<i16> {
    let mut reader = hound::WavReader::open(path).expect("readable WAV");
    let spec = reader.spec();
    assert_eq!(
        (spec.sample_rate, spec.channels, spec.bits_per_sample),
        (SAMPLE_RATE, 1, 16),
        "the WAV must be 16 kHz mono 16-bit"
    );
    reader
        .samples::<i16>()
        .collect::<Result<_, _>>()
        .expect("WAV samples")
}

const SYNTHETIC_POSITIVE: &str = "tests/fixtures/hey_jarvis_espeak.wav";

#[test]
fn synthetic_hey_jarvis_fires_once_and_streams_what_follows() {
    let Some(dir) = model_dir() else { return };
    let audio = read_wav(&Path::new(env!("CARGO_MANIFEST_DIR")).join(SYNTHETIC_POSITIVE));
    let mut gate = load_gate(&dir);
    let outcome = play(&mut gate, &audio);
    assert_eq!(
        outcome.detections.len(),
        1,
        "max score {}",
        outcome.max_score
    );
    let fired_at = outcome.detections[0];
    // "hey jarvis" ends about 1.9 s in; "what time is it" follows after a short pause.
    assert!(
        (samples(1.5)..samples(2.6)).contains(&fired_at),
        "fired at {fired_at}"
    );
    let preroll = GateConfig::default().preroll_samples;
    assert_eq!(outcome.sent, preroll + audio.len() - fired_at);
}

/// openWakeWord's own Python code (0.6.0, onnxruntime, with its start-up noise replaced by this
/// crate's fixed sequence) gives these scores for the synthetic positive's 80 ms chunks 23 to 29.
#[test]
fn scores_match_openwakeword_reference() {
    const REFERENCE: [f32; 7] = [
        0.209_483, 0.985_511, 0.996_822, 0.996_783, 0.994_397, 0.980_084, 0.993_124,
    ];
    let Some(dir) = model_dir() else { return };
    let audio = read_wav(&Path::new(env!("CARGO_MANIFEST_DIR")).join(SYNTHETIC_POSITIVE));
    let mut model = HeyJarvisModel::load(&dir).expect("models load");
    let mut scores = Vec::new();
    for chunk in audio.chunks_exact(CHUNK_SAMPLES) {
        let chunk: &[i16; CHUNK_SAMPLES] = chunk.try_into().expect("chunk");
        scores.push(model.score_chunk(chunk).expect("score"));
    }
    for (i, expected) in REFERENCE.iter().enumerate() {
        let got = scores[23 + i];
        assert!(
            (got - expected).abs() < 1e-3,
            "chunk {}: {got} vs {expected}",
            23 + i
        );
    }
    assert!(scores[..20].iter().all(|s| *s < 0.01));
}

/// For the owner's own check on the PC: `JARVIS_WAKE_POSITIVE_WAV=path/to/clip.wav` (16 kHz mono
/// 16-bit, someone saying "hey Jarvis"). Never commit such a clip.
#[test]
fn positive_wav_from_environment_fires() {
    let Some(path) = std::env::var_os("JARVIS_WAKE_POSITIVE_WAV") else {
        println!("SKIPPED: set JARVIS_WAKE_POSITIVE_WAV to a 16 kHz mono WAV of \"hey Jarvis\"");
        return;
    };
    let Some(dir) = model_dir() else { return };
    let audio = read_wav(Path::new(&path));
    let mut gate = load_gate(&dir);
    let outcome = play(&mut gate, &audio);
    println!(
        "max score {:.4}, detections at samples {:?}",
        outcome.max_score, outcome.detections
    );
    assert!(
        !outcome.detections.is_empty(),
        "no detection; max score {}",
        outcome.max_score
    );
}

#[test]
fn detector_is_send() {
    fn is_send<T: Send>() {}
    is_send::<OpenWakeWord>();
    is_send::<Box<dyn Detector + Send>>();
}
