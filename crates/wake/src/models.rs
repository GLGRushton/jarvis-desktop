//! The pinned model files and their checks.
//!
//! The models are not in this repository. openWakeWord's code is Apache-2.0, but its pretrained
//! models, these three included, are published under CC BY-NC-SA 4.0. Personal use in a household
//! is within that licence, but bundling them would put non-commercial, share-alike terms on an MIT
//! repository and on every installer built from it, for a feature most people never turn on. So
//! the app downloads them when the person opts in, from the URLs below, and refuses any file whose
//! SHA-256 is not the pinned one. `scripts/fetch-wake-models.sh` does the same for development.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::detector::WakeError;

/// The openWakeWord release the models come from.
pub const MODEL_RELEASE: &str = "v0.5.1";

/// Attribution the app shows in its licences page.
pub const MODEL_ATTRIBUTION: &str = "Wake word models from openWakeWord by David Scripka \
(https://github.com/dscripka/openWakeWord), licensed CC BY-NC-SA 4.0 \
(https://creativecommons.org/licenses/by-nc-sa/4.0/). The embedding model is derived from \
Google's speech_embedding model.";

/// One pinned model file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelFile {
    /// The file name, used on disk.
    pub name: &'static str,
    /// Where to download it.
    pub url: &'static str,
    /// Its SHA-256, lower-case hex.
    pub sha256: &'static str,
}

/// openWakeWord's melspectrogram front end.
pub const MELSPECTROGRAM: ModelFile = ModelFile {
    name: "melspectrogram.onnx",
    url: "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/melspectrogram.onnx",
    sha256: "ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f",
};

/// The shared speech embedding model.
pub const EMBEDDING: ModelFile = ModelFile {
    name: "embedding_model.onnx",
    url: "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/embedding_model.onnx",
    sha256: "70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f",
};

/// The "hey jarvis" classifier.
pub const HEY_JARVIS: ModelFile = ModelFile {
    name: "hey_jarvis_v0.1.onnx",
    url: "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/hey_jarvis_v0.1.onnx",
    sha256: "94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb",
};

/// Every file the detector needs, in pipeline order.
pub const ALL: [ModelFile; 3] = [MELSPECTROGRAM, EMBEDDING, HEY_JARVIS];

/// Lower-case hex SHA-256 of some bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl ModelFile {
    /// Checks bytes (a fresh download, say) against the pinned hash.
    pub fn verify(&self, bytes: &[u8]) -> Result<(), WakeError> {
        let actual = sha256_hex(bytes);
        if actual == self.sha256 {
            Ok(())
        } else {
            Err(WakeError::Checksum {
                file: self.name.to_owned(),
                expected: self.sha256.to_owned(),
                actual,
            })
        }
    }

    /// Reads the file from a directory and checks it.
    pub fn read_verified(&self, dir: &Path) -> Result<Vec<u8>, WakeError> {
        let path = dir.join(self.name);
        let bytes = std::fs::read(&path).map_err(|source| WakeError::Io {
            file: path.display().to_string(),
            source,
        })?;
        self.verify(&bytes)?;
        Ok(bytes)
    }
}

/// Whether every model file is in `dir` with the pinned hash; lists the ones that are not.
pub fn missing_or_wrong(dir: &Path) -> Vec<PathBuf> {
    ALL.iter()
        .filter(|file| file.read_verified(dir).is_err())
        .map(|file| dir.join(file.name))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_are_well_formed_and_urls_pinned_to_release() {
        for file in ALL {
            assert_eq!(file.sha256.len(), 64, "{}", file.name);
            assert!(file
                .sha256
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
            assert!(file.url.starts_with("https://"));
            assert!(file.url.contains(MODEL_RELEASE));
            assert!(file.url.ends_with(file.name));
        }
    }

    #[test]
    fn wrong_bytes_are_refused() {
        let err = HEY_JARVIS.verify(b"not a model");
        assert!(matches!(err, Err(WakeError::Checksum { .. })));
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn missing_directory_lists_every_file() {
        let dir = Path::new("/nonexistent/jarvis-wake-test");
        assert_eq!(missing_or_wrong(dir).len(), ALL.len());
    }
}
