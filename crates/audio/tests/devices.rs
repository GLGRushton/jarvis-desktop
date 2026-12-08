//! Real devices, where there are any. CI runners have none: these skip, saying so.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::time::Duration;

use bytes::Bytes;
use jarvis_audio::{AudioError, Microphone, Playback, PlaybackEnd, FRAME_SAMPLES};
use tokio::sync::mpsc;

fn skip(what: &str, e: &AudioError) {
    eprintln!("skipping {what}: {e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn microphone_gives_frames_and_stop_closes_the_channel() {
    let (tx, mut rx) = mpsc::channel(64);
    let mut mic = Microphone::new(None);
    if let Err(e) = mic.start(tx) {
        return skip("microphone", &e);
    }
    let Ok(Some(frame)) = tokio::time::timeout(Duration::from_secs(2), rx.recv()).await else {
        mic.stop();
        return eprintln!("skipping microphone: no frames (a null device?)");
    };
    assert_eq!(frame.len(), FRAME_SAMPLES);
    mic.stop();
    while rx.recv().await.is_some() {}
}

#[tokio::test(flavor = "multi_thread")]
async fn playback_of_the_fixture() {
    let (tx, rx) = mpsc::channel(4);
    let pb = match Playback::start(None, rx) {
        Ok(p) => p,
        Err(e) => return skip("playback", &e),
    };
    tx.send(Bytes::from_static(include_bytes!(
        "fixtures/tone-440hz-24k-mono.mp3"
    )))
    .await
    .unwrap();
    drop(tx);
    let end = tokio::time::timeout(Duration::from_secs(5), pb.finished())
        .await
        .unwrap();
    assert!(
        matches!(
            end,
            PlaybackEnd::Finished | PlaybackEnd::Failed(AudioError::Device(_))
        ),
        "{end:?}"
    );
}

#[test]
fn listing_devices_does_not_panic() {
    let _ = jarvis_audio::input_devices();
    let _ = jarvis_audio::output_devices();
}
