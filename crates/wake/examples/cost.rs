//! Measures what the detector costs per 80 ms chunk on this machine.
//!
//! `cargo run --release -p jarvis-wake --example cost [model-dir]`
//! (default model directory: crates/wake/models, filled by scripts/fetch-wake-models.sh).

use std::path::PathBuf;
use std::time::{Duration, Instant};

use jarvis_wake::{HeyJarvisModel, CHUNK_SAMPLES};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models"));
    let started = Instant::now();
    let mut model = HeyJarvisModel::load(&dir)?;
    println!("load: {:?}", started.elapsed());

    // Two minutes of pseudo-random noise.
    let mut state = 0x1234_5678u32;
    let mut chunk = [0i16; CHUNK_SAMPLES];
    let mut times: Vec<Duration> = Vec::with_capacity(1_500);
    for _ in 0..1_500 {
        for sample in chunk.iter_mut() {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            *sample = (state >> 20) as i16 - 2_048;
        }
        let t = Instant::now();
        model.score_chunk(&chunk)?;
        times.push(t.elapsed());
    }
    let total: Duration = times.iter().sum();
    times.sort();
    let mean = total / times.len() as u32;
    println!(
        "per 80 ms chunk: mean {:?}, median {:?}, p99 {:?}, max {:?}; one core busy {:.1}%",
        mean,
        times[times.len() / 2],
        times[times.len() * 99 / 100],
        times[times.len() - 1],
        mean.as_secs_f64() / 0.080 * 100.0
    );
    Ok(())
}
