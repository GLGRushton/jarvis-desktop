//! The detector interface, the sensitivity setting and the trigger rule shared by detectors.

use std::fmt;

/// Samples per second of the audio every detector takes: 16 kHz mono 16-bit PCM.
pub const SAMPLE_RATE: u32 = 16_000;

/// One 80 ms step of openWakeWord's pipeline, in samples.
pub const CHUNK_SAMPLES: usize = 1_280;

/// The wake word was heard.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Detection {
    /// The model's score for the 80 ms step that fired, from 0 to 1.
    pub score: f32,
}

/// Something that listens to 16 kHz mono audio and says when the wake word was heard.
///
/// The gate feeds it every frame while listening, whatever the frame's length, and calls
/// [`Detector::reset`] when a turn ends, so audio from one turn never counts towards the next.
pub trait Detector {
    /// Takes the next samples of the stream. Returns a detection if the wake word fired within
    /// them.
    fn feed(&mut self, samples: &[i16]) -> Result<Option<Detection>, WakeError>;

    /// Forgets all audio heard so far.
    fn reset(&mut self);
}

/// How eager the detector is, from 0 (hardly ever fires) to 1 (fires on little evidence).
///
/// It maps to the score threshold as `threshold = 1 - sensitivity`, so the default of 0.5 gives
/// openWakeWord's recommended threshold of 0.5. The threshold is kept between 0.1 and 0.9: below
/// 0.1 the model fires on ordinary speech, and above 0.9 it misses most real wake words.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sensitivity(f32);

impl Sensitivity {
    /// The lowest and highest score thresholds the setting can reach.
    pub const THRESHOLD_RANGE: (f32, f32) = (0.1, 0.9);

    /// A sensitivity from 0 to 1. Values outside that range, and NaN, are clamped (NaN gives the
    /// default).
    pub fn new(value: f32) -> Self {
        if value.is_nan() {
            return Self::default();
        }
        Self(value.clamp(0.0, 1.0))
    }

    /// The setting as given, from 0 to 1.
    pub fn value(self) -> f32 {
        self.0
    }

    /// The score at or above which a step counts as a detection.
    pub fn threshold(self) -> f32 {
        let (low, high) = Self::THRESHOLD_RANGE;
        (1.0 - self.0).clamp(low, high)
    }
}

impl Default for Sensitivity {
    fn default() -> Self {
        Self(0.5)
    }
}

/// Settings shared by detectors.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DetectorConfig {
    /// How eager the detector is.
    pub sensitivity: Sensitivity,
    /// After a detection, scores are ignored for this many 80 ms steps of audio. Counted in audio,
    /// not wall-clock time, so it needs no clock. The default, 25 steps, is 2 seconds, the same as
    /// Home Assistant's openWakeWord add-on.
    pub refractory_chunks: u32,
}

impl Default for DetectorConfig {
    fn default() -> Self {
        Self {
            sensitivity: Sensitivity::default(),
            refractory_chunks: 25,
        }
    }
}

/// Turns a stream of per-step scores into detections: a threshold and a refractory period.
#[derive(Debug, Clone)]
pub struct Trigger {
    config: DetectorConfig,
    cooldown: u32,
}

impl Trigger {
    /// A trigger with the given settings.
    pub fn new(config: DetectorConfig) -> Self {
        Self {
            config,
            cooldown: 0,
        }
    }

    /// The settings in use.
    pub fn config(&self) -> DetectorConfig {
        self.config
    }

    /// Changes the sensitivity; takes effect from the next step.
    pub fn set_sensitivity(&mut self, sensitivity: Sensitivity) {
        self.config.sensitivity = sensitivity;
    }

    /// Takes the score of one 80 ms step.
    pub fn observe(&mut self, score: f32) -> Option<Detection> {
        if self.cooldown > 0 {
            self.cooldown -= 1;
            return None;
        }
        if score >= self.config.sensitivity.threshold() {
            self.cooldown = self.config.refractory_chunks;
            return Some(Detection { score });
        }
        None
    }

    /// Ends any refractory period.
    pub fn reset(&mut self) {
        self.cooldown = 0;
    }
}

/// What can go wrong in this crate. All of these are expected failures and are returned, never
/// raised.
#[derive(Debug)]
pub enum WakeError {
    /// A model file could not be read.
    Io {
        /// The file.
        file: String,
        /// What the operating system said.
        source: std::io::Error,
    },
    /// A model file is not the pinned one.
    Checksum {
        /// The file.
        file: String,
        /// The pinned SHA-256, hex.
        expected: String,
        /// The file's SHA-256, hex.
        actual: String,
    },
    /// The inference runtime refused a model or failed to run it.
    Model(String),
}

impl fmt::Display for WakeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io { file, source } => write!(f, "cannot read model file {file}: {source}"),
            Self::Checksum {
                file,
                expected,
                actual,
            } => {
                write!(
                    f,
                    "model file {file} has SHA-256 {actual}, expected {expected}"
                )
            }
            Self::Model(message) => write!(f, "wake word model failed: {message}"),
        }
    }
}

impl std::error::Error for WakeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io { source, .. } => Some(source),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_sensitivity_gives_openwakeword_threshold() {
        assert_eq!(Sensitivity::default().threshold(), 0.5);
    }

    #[test]
    fn sensitivity_is_clamped() {
        assert_eq!(Sensitivity::new(-3.0).value(), 0.0);
        assert_eq!(Sensitivity::new(7.0).value(), 1.0);
        assert_eq!(Sensitivity::new(f32::NAN), Sensitivity::default());
        assert_eq!(Sensitivity::new(0.0).threshold(), 0.9);
        assert_eq!(Sensitivity::new(1.0).threshold(), 0.1);
        assert!((Sensitivity::new(0.8).threshold() - 0.2).abs() < 1e-6);
    }

    #[test]
    fn trigger_fires_at_threshold_then_waits_out_refractory_period() {
        let mut trigger = Trigger::new(DetectorConfig {
            refractory_chunks: 3,
            ..Default::default()
        });
        assert_eq!(trigger.observe(0.49), None);
        assert_eq!(trigger.observe(0.5), Some(Detection { score: 0.5 }));
        assert_eq!(trigger.observe(0.9), None);
        assert_eq!(trigger.observe(0.9), None);
        assert_eq!(trigger.observe(0.9), None);
        assert_eq!(trigger.observe(0.9), Some(Detection { score: 0.9 }));
    }

    #[test]
    fn reset_ends_refractory_period() {
        let mut trigger = Trigger::new(DetectorConfig::default());
        assert!(trigger.observe(0.99).is_some());
        assert!(trigger.observe(0.99).is_none());
        trigger.reset();
        assert!(trigger.observe(0.99).is_some());
    }
}
