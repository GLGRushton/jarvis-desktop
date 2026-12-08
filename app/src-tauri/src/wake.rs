//! The opt-in wake word (card D-5), wired to the microphone and to turns.
//!
//! While it is on, a thread owns a microphone and feeds every frame to the gate. Nothing leaves
//! the PC until "hey Jarvis" fires; then the gate's held audio and the live frames go into a turn.
//! The gate is switched off while a turn runs or a reply plays, so the reply is never heard.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use jarvis_audio::Microphone;
use jarvis_wake::{
    models, AudioSink, DetectorConfig, GateConfig, GateEvent, IndicatorState, OpenWakeWord,
    Sensitivity, SinkClosed, WakeGate,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::mpsc;

use crate::{settings, voice};

/// The indicator. Payload: [`Indicator`].
pub const WAKE: &str = "wake";

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Indicator {
    Off,
    Listening,
    Triggered,
    Streaming,
}

impl From<IndicatorState> for Indicator {
    fn from(s: IndicatorState) -> Self {
        match s {
            IndicatorState::Off => Self::Off,
            IndicatorState::Listening => Self::Listening,
            IndicatorState::Triggered => Self::Triggered,
            IndicatorState::Streaming => Self::Streaming,
        }
    }
}

struct Runner {
    paused: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Wake(Mutex<Option<Runner>>);

fn lock(w: &Wake) -> std::sync::MutexGuard<'_, Option<Runner>> {
    match w.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    }
}

fn model_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("wake-models"))
}

/// Pause while a turn runs or a reply plays.
pub fn set_paused<R: Runtime>(app: &AppHandle<R>, paused: bool) {
    if let Some(r) = lock(&app.state::<Wake>()).as_ref() {
        r.paused.store(paused, Ordering::SeqCst);
    }
}

/// Start listening if the person has turned the wake word on and the models are here.
pub fn start_if_enabled<R: Runtime>(app: &AppHandle<R>) {
    let s = settings::load(app);
    let Some(dir) = model_dir(app) else { return };
    // Muted: the microphone stays closed; unmuting starts it again (`surface_cmds`).
    if crate::surface_cmds::muted(app) {
        stop(app);
        return;
    }
    if !s.wake_word || !models::missing_or_wrong(&dir).is_empty() {
        let _ = app.emit(WAKE, Indicator::Off);
        return;
    }
    stop(app);
    let paused = Arc::new(AtomicBool::new(false));
    let halt = Arc::new(AtomicBool::new(false));
    *lock(&app.state::<Wake>()) = Some(Runner {
        paused: paused.clone(),
        stop: halt.clone(),
    });
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = listen(&app, &dir, &s, &paused, &halt) {
            eprintln!("wake word stopped: {e}");
        }
        // Stopped by a mute, the wake word is still on: the window says it is paused.
        if !crate::surface_cmds::muted(&app) {
            let _ = app.emit(WAKE, Indicator::Off);
        }
    });
}

pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    if let Some(r) = lock(&app.state::<Wake>()).take() {
        r.stop.store(true, Ordering::SeqCst);
    }
}

/// Download the models on opt-in, check their hashes, and save the setting.
pub async fn enable<R: Runtime>(app: &AppHandle<R>, on: bool) -> Result<(), String> {
    let mut s = settings::load(app);
    s.wake_word = on;
    settings::save(app, &s)?;
    if !on {
        stop(app);
        let _ = app.emit(WAKE, Indicator::Off);
        return Ok(());
    }
    let dir = model_dir(app).ok_or("no data folder")?;
    if !models::missing_or_wrong(&dir).is_empty() {
        download(&dir).await?;
    }
    start_if_enabled(app);
    Ok(())
}

async fn download(dir: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tls = jarvis_assist::server::tls_config(None).map_err(|e| e.to_string())?;
    let http = jarvis_assist::server::http_client(&tls).map_err(|e| e.to_string())?;
    for m in models::ALL {
        let bytes = http
            .get(m.url)
            .timeout(std::time::Duration::from_secs(120))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|e| e.to_string())?
            .bytes()
            .await
            .map_err(|e| e.to_string())?;
        m.verify(&bytes).map_err(|e| e.to_string())?;
        std::fs::write(dir.join(m.name), &bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Sends the gate's audio into a turn.
struct TurnSink(mpsc::Sender<Vec<i16>>);

impl AudioSink for TurnSink {
    fn send(&mut self, samples: &[i16]) -> Result<(), SinkClosed> {
        // A full channel drops audio rather than block the microphone thread; a closed one ends
        // the stream (the turn heard the end of speech).
        match self.0.try_send(samples.to_vec()) {
            Ok(()) | Err(mpsc::error::TrySendError::Full(_)) => Ok(()),
            Err(mpsc::error::TrySendError::Closed(_)) => Err(SinkClosed),
        }
    }
}

fn listen<R: Runtime>(
    app: &AppHandle<R>,
    dir: &std::path::Path,
    s: &settings::Settings,
    paused: &AtomicBool,
    halt: &AtomicBool,
) -> Result<(), String> {
    let config = DetectorConfig {
        sensitivity: Sensitivity::new(s.wake_sensitivity),
        ..DetectorConfig::default()
    };
    let detector = OpenWakeWord::load(dir, config).map_err(|e| e.to_string())?;
    let mut gate: WakeGate<OpenWakeWord, TurnSink> = WakeGate::new(detector, GateConfig::default());
    let hook_app = app.clone();
    gate.on_state_change(move |st| {
        let _ = hook_app.emit(WAKE, Indicator::from(st));
    });
    let (tx, mut rx) = mpsc::channel(256);
    let mut mic = Microphone::new(s.microphone.clone());
    mic.start(tx).map_err(|e| e.to_string())?;
    gate.enable();
    while !halt.load(Ordering::SeqCst) {
        let Some(frame) = rx.blocking_recv() else {
            break;
        };
        let streaming = gate.state() == IndicatorState::Streaming;
        if paused.load(Ordering::SeqCst) && !streaming && gate.state() != IndicatorState::Triggered
        {
            gate.disable();
            continue;
        }
        gate.enable();
        match gate.push(&frame).map_err(|e| e.to_string())? {
            GateEvent::Detected(_) => {
                let (atx, arx) = mpsc::channel(256);
                if !matches!(gate.begin_stream(TurnSink(atx)), Ok(GateEvent::Quiet)) {
                    continue;
                }
                let app2 = app.clone();
                tauri::async_runtime::spawn(async move {
                    // Not connected: the receiver drops, the sink closes, the gate listens again.
                    let _ = voice::start_from_wake(&app2, arx).await;
                });
            }
            GateEvent::Quiet | GateEvent::HoldExpired | GateEvent::SinkClosed => {}
        }
    }
    mic.stop();
    Ok(())
}
