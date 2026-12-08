//! The last good answer per route, on disk, for when the house cannot be reached.
//!
//! One file per route, named by the route's SHA-256, holding `{route, fetched_at_ms, data}`.
//! The folder is the app's own cache folder under the person's Windows profile. It is cleared
//! on sign-out and sign-in, so one person's data is never shown to the next, and it is kept
//! under a size cap by dropping the oldest entries.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

/// The default cap on the whole cache.
pub const DEFAULT_CAP_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Entry {
    route: String,
    fetched_at_ms: u64,
    data: Value,
}

/// The on-disk cache. Every failure is quiet: a cache that cannot be written is just empty.
#[derive(Debug, Clone)]
pub struct Cache {
    dir: PathBuf,
    cap_bytes: u64,
}

impl Cache {
    pub fn new(dir: PathBuf, cap_bytes: u64) -> Self {
        Self { dir, cap_bytes }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn file_for(&self, route: &str) -> PathBuf {
        let digest = Sha256::digest(route.as_bytes());
        let name: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        self.dir.join(format!("{name}.json"))
    }

    /// The last good answer for `route` and when it was fetched.
    pub async fn get(&self, route: &str) -> Option<(Value, u64)> {
        let bytes = tokio::fs::read(self.file_for(route)).await.ok()?;
        let entry: Entry = serde_json::from_slice(&bytes).ok()?;
        (entry.route == route).then_some((entry.data, entry.fetched_at_ms))
    }

    /// Keep `data` as the last good answer for `route`. Too big to fit is not kept.
    pub async fn put(&self, route: &str, fetched_at_ms: u64, data: &Value) {
        let entry = Entry {
            route: route.to_owned(),
            fetched_at_ms,
            data: data.clone(),
        };
        let Ok(bytes) = serde_json::to_vec(&entry) else {
            return;
        };
        if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > self.cap_bytes {
            return;
        }
        if tokio::fs::create_dir_all(&self.dir).await.is_err() {
            return;
        }
        let file = self.file_for(route);
        let tmp = file.with_extension("tmp");
        if tokio::fs::write(&tmp, &bytes).await.is_err()
            || tokio::fs::rename(&tmp, &file).await.is_err()
        {
            let _ = tokio::fs::remove_file(&tmp).await;
            return;
        }
        self.trim().await;
    }

    /// Drop the oldest entries until the cache fits its cap.
    async fn trim(&self) {
        let Ok(mut dir) = tokio::fs::read_dir(&self.dir).await else {
            return;
        };
        let mut files = Vec::new();
        while let Ok(Some(e)) = dir.next_entry().await {
            let path = e.path();
            if path.extension().is_some_and(|x| x == "json") {
                if let Ok(meta) = e.metadata().await {
                    let at = meta.modified().ok();
                    files.push((at, meta.len(), path));
                }
            }
        }
        let mut total: u64 = files.iter().map(|f| f.1).sum();
        files.sort_by_key(|f| f.0);
        for (_, len, path) in files {
            if total <= self.cap_bytes {
                break;
            }
            if tokio::fs::remove_file(&path).await.is_ok() {
                total = total.saturating_sub(len);
            }
        }
    }

    /// Forget everything (sign-out, sign-in).
    pub async fn clear(&self) {
        let Ok(mut dir) = tokio::fs::read_dir(&self.dir).await else {
            return;
        };
        while let Ok(Some(e)) = dir.next_entry().await {
            let path = e.path();
            if path.extension().is_some_and(|x| x == "json" || x == "tmp") {
                let _ = tokio::fs::remove_file(path).await;
            }
        }
    }
}
