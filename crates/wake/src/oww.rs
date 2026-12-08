//! openWakeWord's "hey jarvis" model, run with tract (pure Rust, no native runtime).
//!
//! This follows openWakeWord's streaming code (`openwakeword/utils.py`, `AudioFeatures`, and
//! `openwakeword/model.py`, `Model.predict`) step for step:
//!
//! 1. Audio is taken in 80 ms chunks of 1280 samples, as `f32` holding the raw `i16` values.
//! 2. Each chunk, with the 480 samples before it (fewer at the very start), goes through
//!    `melspectrogram.onnx`, giving 8 frames of 32 mel bins (5 for the first chunk). Each value is
//!    scaled as `x / 10 + 2`, and the frames join a buffer that starts as 76 rows of ones.
//! 3. The last 76 mel frames go through `embedding_model.onnx`, giving one 96-value embedding per
//!    chunk. The embedding buffer starts with embeddings of 4 seconds of noise.
//! 4. The last 16 embeddings go through `hey_jarvis_v0.1.onnx`, giving a score from 0 to 1.
//! 5. The first 5 scores after a start or reset are reported as 0, while the buffers fill.
//!
//! openWakeWord seeds step 3 with random noise; this uses a fixed pseudo-random sequence instead,
//! so runs are repeatable.

use std::collections::VecDeque;
use std::path::Path;

use tract_onnx::prelude::*;

use crate::detector::{
    Detection, Detector, DetectorConfig, Sensitivity, Trigger, WakeError, CHUNK_SAMPLES,
};
use crate::models;

const MEL_BINS: usize = 32;
const MEL_WINDOW: usize = 76;
const EMBEDDING_DIM: usize = 96;
const CLASSIFIER_WINDOW: usize = 16;
/// Samples of history passed to the melspectrogram model with each chunk (3 hops of 160).
const MEL_CONTEXT: usize = 480;
const WARM_UP_CHUNKS: u32 = 5;
/// openWakeWord fills its first embeddings from 4 s of noise in [-1000, 1000).
const NOISE_SAMPLES: usize = 4 * 16_000;

type Plan = TypedSimpleState;

fn model_err(e: impl std::fmt::Display) -> WakeError {
    WakeError::Model(e.to_string())
}

fn plan(bytes: &[u8], shape: &[usize]) -> Result<Plan, WakeError> {
    tract_onnx::onnx()
        .model_for_read(&mut std::io::Cursor::new(bytes))
        .and_then(|m| m.with_input_fact(0, f32::fact(shape).into()))
        .and_then(|m| m.into_optimized())
        .and_then(|m| m.into_runnable())
        .and_then(|p| p.spawn())
        .map_err(model_err)
}

fn run(plan: &mut Plan, shape: &[usize], input: &[f32]) -> Result<Vec<f32>, WakeError> {
    let tensor = Tensor::from_shape(shape, input).map_err(model_err)?;
    let outputs = plan.run(tvec!(tensor.into())).map_err(model_err)?;
    let output = outputs
        .first()
        .ok_or_else(|| WakeError::Model("no output".into()))?;
    let view = output.to_plain_array_view::<f32>().map_err(model_err)?;
    Ok(view.iter().copied().collect())
}

/// Deterministic stand-in for openWakeWord's `np.random.randint(-1000, 1000, 64000)`.
fn noise() -> Vec<f32> {
    let mut state: u32 = 0x2545_f491;
    (0..NOISE_SAMPLES)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            (state % 2000) as f32 - 1000.0
        })
        .collect()
}

/// The three models and the streaming buffers between them. Gives one score per 80 ms chunk.
pub struct HeyJarvisModel {
    mel_first: Plan,
    mel: Plan,
    embedding: Plan,
    classifier: Plan,
    /// Embeddings of noise that the embedding buffer starts with (the last 16 are all that matter).
    initial_features: VecDeque<Vec<f32>>,
    /// The latest samples, at most one chunk plus [`MEL_CONTEXT`].
    history: Vec<f32>,
    mel_frames: VecDeque<[f32; MEL_BINS]>,
    features: VecDeque<Vec<f32>>,
    scored: u32,
    /// Reused input buffers.
    mel_input: Vec<f32>,
    embedding_input: Vec<f32>,
    classifier_input: Vec<f32>,
}

impl HeyJarvisModel {
    /// Loads the models from a directory, checking each against its pinned hash.
    pub fn load(dir: &Path) -> Result<Self, WakeError> {
        let mel = models::MELSPECTROGRAM.read_verified(dir)?;
        let embedding = models::EMBEDDING.read_verified(dir)?;
        let classifier = models::HEY_JARVIS.read_verified(dir)?;
        Self::from_bytes(&mel, &embedding, &classifier)
    }

    /// Builds the model from the three files' bytes, unchecked (for callers that verified them).
    pub fn from_bytes(mel: &[u8], embedding: &[u8], classifier: &[u8]) -> Result<Self, WakeError> {
        let mut mel_noise = plan(mel, &[1, NOISE_SAMPLES])?;
        let mel_first = plan(mel, &[1, CHUNK_SAMPLES])?;
        let mel_plan = plan(mel, &[1, CHUNK_SAMPLES + MEL_CONTEXT])?;
        let mut embedding = plan(embedding, &[1, MEL_WINDOW, MEL_BINS, 1])?;
        let classifier = plan(classifier, &[1, CLASSIFIER_WINDOW, EMBEDDING_DIM])?;

        // As openWakeWord's `_get_embeddings`: mel frames of the noise, windows of 76 stepping 8.
        let spec = run(&mut mel_noise, &[1, NOISE_SAMPLES], &noise())?;
        let frames: Vec<&[f32]> = spec.chunks_exact(MEL_BINS).collect();
        let starts: Vec<usize> = (0..frames.len())
            .step_by(8)
            .filter(|i| i + MEL_WINDOW <= frames.len())
            .collect();
        let mut initial_features = VecDeque::with_capacity(CLASSIFIER_WINDOW);
        let skip = starts.len().saturating_sub(CLASSIFIER_WINDOW);
        for &start in &starts[skip..] {
            let window: Vec<f32> = frames[start..start + MEL_WINDOW]
                .iter()
                .flat_map(|row| row.iter().map(|x| x / 10.0 + 2.0))
                .collect();
            initial_features.push_back(run(
                &mut embedding,
                &[1, MEL_WINDOW, MEL_BINS, 1],
                &window,
            )?);
        }
        if initial_features.len() != CLASSIFIER_WINDOW {
            return Err(WakeError::Model(
                "melspectrogram gave too few frames".into(),
            ));
        }

        let mut model = Self {
            mel_first,
            mel: mel_plan,
            embedding,
            classifier,
            initial_features,
            history: Vec::with_capacity(CHUNK_SAMPLES + MEL_CONTEXT),
            mel_frames: VecDeque::with_capacity(MEL_WINDOW + 8),
            features: VecDeque::with_capacity(CLASSIFIER_WINDOW + 1),
            scored: 0,
            mel_input: Vec::with_capacity(CHUNK_SAMPLES + MEL_CONTEXT),
            embedding_input: Vec::with_capacity(MEL_WINDOW * MEL_BINS),
            classifier_input: Vec::with_capacity(CLASSIFIER_WINDOW * EMBEDDING_DIM),
        };
        model.reset();
        Ok(model)
    }

    /// Forgets all audio, as openWakeWord's `Model.reset`.
    pub fn reset(&mut self) {
        self.history.clear();
        self.mel_frames.clear();
        self.mel_frames
            .extend(std::iter::repeat_n([1.0; MEL_BINS], MEL_WINDOW));
        self.features = self.initial_features.clone();
        self.scored = 0;
    }

    /// Scores one 80 ms chunk.
    pub fn score_chunk(&mut self, chunk: &[i16; CHUNK_SAMPLES]) -> Result<f32, WakeError> {
        // Keep the context before this chunk, then add it.
        let keep = self.history.len().min(MEL_CONTEXT);
        self.history.drain(..self.history.len() - keep);
        self.history.extend(chunk.iter().map(|&s| f32::from(s)));

        self.mel_input.clear();
        self.mel_input.extend_from_slice(&self.history);
        let (plan, len) = if self.history.len() == CHUNK_SAMPLES {
            (&mut self.mel_first, CHUNK_SAMPLES)
        } else {
            (&mut self.mel, CHUNK_SAMPLES + MEL_CONTEXT)
        };
        let spec = run(plan, &[1, len], &self.mel_input)?;
        for row in spec.chunks_exact(MEL_BINS) {
            let mut frame = [0.0; MEL_BINS];
            for (out, x) in frame.iter_mut().zip(row) {
                *out = x / 10.0 + 2.0;
            }
            self.mel_frames.push_back(frame);
        }
        while self.mel_frames.len() > MEL_WINDOW {
            self.mel_frames.pop_front();
        }

        self.embedding_input.clear();
        self.embedding_input
            .extend(self.mel_frames.iter().flatten());
        let embedding = run(
            &mut self.embedding,
            &[1, MEL_WINDOW, MEL_BINS, 1],
            &self.embedding_input,
        )?;
        self.features.push_back(embedding);
        while self.features.len() > CLASSIFIER_WINDOW {
            self.features.pop_front();
        }

        self.classifier_input.clear();
        self.classifier_input.extend(self.features.iter().flatten());
        let score = run(
            &mut self.classifier,
            &[1, CLASSIFIER_WINDOW, EMBEDDING_DIM],
            &self.classifier_input,
        )?
        .first()
        .copied()
        .ok_or_else(|| WakeError::Model("classifier gave no score".into()))?;

        self.scored = self.scored.saturating_add(1);
        Ok(if self.scored <= WARM_UP_CHUNKS {
            0.0
        } else {
            score
        })
    }
}

/// The "hey jarvis" detector: the model, chunking of any-length frames, and the trigger rule.
pub struct OpenWakeWord {
    model: HeyJarvisModel,
    trigger: Trigger,
    pending: Vec<i16>,
    last_score: f32,
}

impl OpenWakeWord {
    /// Loads the pinned models from a directory.
    pub fn load(dir: &Path, config: DetectorConfig) -> Result<Self, WakeError> {
        Ok(Self::new(HeyJarvisModel::load(dir)?, config))
    }

    /// Wraps an already loaded model.
    pub fn new(model: HeyJarvisModel, config: DetectorConfig) -> Self {
        Self {
            model,
            trigger: Trigger::new(config),
            pending: Vec::with_capacity(CHUNK_SAMPLES),
            last_score: 0.0,
        }
    }

    /// The score of the latest 80 ms chunk, for a level meter or for tuning the sensitivity.
    pub fn last_score(&self) -> f32 {
        self.last_score
    }

    /// Changes the sensitivity; takes effect from the next chunk.
    pub fn set_sensitivity(&mut self, sensitivity: Sensitivity) {
        self.trigger.set_sensitivity(sensitivity);
    }
}

impl Detector for OpenWakeWord {
    fn feed(&mut self, samples: &[i16]) -> Result<Option<Detection>, WakeError> {
        let mut fired: Option<Detection> = None;
        let mut rest = samples;
        while !rest.is_empty() {
            let take = (CHUNK_SAMPLES - self.pending.len()).min(rest.len());
            self.pending.extend_from_slice(&rest[..take]);
            rest = &rest[take..];
            let Ok(chunk) = <&[i16; CHUNK_SAMPLES]>::try_from(self.pending.as_slice()) else {
                continue;
            };
            let score = self.model.score_chunk(chunk);
            self.pending.clear();
            let score = score?;
            self.last_score = score;
            if let Some(detection) = self.trigger.observe(score) {
                fired.get_or_insert(detection);
            }
        }
        Ok(fired)
    }

    fn reset(&mut self) {
        self.model.reset();
        self.trigger.reset();
        self.pending.clear();
        self.last_score = 0.0;
    }
}
