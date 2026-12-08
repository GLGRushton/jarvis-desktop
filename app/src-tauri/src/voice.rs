//! Push-to-talk (card D-3) and playing replies.
//!
//! The hotkey toggles: the first press opens the microphone and starts a turn (audio is kept from
//! the press while the run opens), a second press ends the speech, and a press while Jarvis speaks
//! stops him. The microphone is never open while a reply plays (design lesson 6).

use std::sync::{Arc, Mutex};

use jarvis_assist::{Request, TurnEvent};
use jarvis_audio::{Microphone, Playback};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::mpsc;

use crate::house::House;
use crate::{settings, wake};

/// What the window and the pill show. Event name: [`VOICE`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Idle,
    Listening,
    Thinking,
    Speaking,
}

pub const VOICE: &str = "voice";
/// What happened in a turn, for the window. Payload: [`TurnUpdate`].
pub const TURN: &str = "turn";

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TurnUpdate {
    Heard { text: String },
    Reply { text: String },
    Failed { code: String },
}

#[derive(Default)]
enum State {
    #[default]
    Idle,
    Listening(Arc<Mutex<Microphone>>),
    Thinking,
    Speaking(Arc<Playback>),
}

#[derive(Default)]
pub struct Voice(Mutex<State>);

fn lock(v: &Voice) -> std::sync::MutexGuard<'_, State> {
    match v.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    }
}

fn set<R: Runtime>(app: &AppHandle<R>, s: State) {
    let phase = match &s {
        State::Idle => Phase::Idle,
        State::Listening(_) => Phase::Listening,
        State::Thinking => Phase::Thinking,
        State::Speaking(_) => Phase::Speaking,
    };
    *lock(&app.state::<Voice>()) = s;
    let _ = app.emit(VOICE, phase);
    // The wake word listens only while nothing else is going on.
    wake::set_paused(app, phase != Phase::Idle);
}

fn stop_mic(mic: &Arc<Mutex<Microphone>>) {
    if let Ok(mut m) = mic.lock() {
        // Dropping the sender inside ends the speech in the turn.
        m.stop();
    }
}

/// The hotkey was pressed.
pub fn on_press<R: Runtime>(app: &AppHandle<R>) {
    let current = std::mem::take(&mut *lock(&app.state::<Voice>()));
    match current {
        // Muted: nothing is captured until the person unmutes (`surface_cmds`).
        State::Idle if crate::surface_cmds::muted(app) => {
            failed(app, "muted");
        }
        State::Idle => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { start_listening(&app).await });
        }
        State::Listening(mic) => {
            stop_mic(&mic);
            set(app, State::Thinking);
        }
        State::Thinking => set(app, State::Thinking),
        State::Speaking(p) => {
            p.stop();
            set(app, State::Speaking(p));
        }
    }
}

/// Mute: end any listening (what was heard so far still goes to the turn) and stop any reply
/// that is playing. Later replies are not played while muted.
pub fn silence<R: Runtime>(app: &AppHandle<R>) {
    let current = std::mem::take(&mut *lock(&app.state::<Voice>()));
    match current {
        State::Listening(mic) => {
            stop_mic(&mic);
            set(app, State::Thinking);
        }
        State::Speaking(p) => {
            p.stop();
            set(app, State::Speaking(p));
        }
        other => *lock(&app.state::<Voice>()) = other,
    }
}

async fn start_listening<R: Runtime>(app: &AppHandle<R>) {
    let Some(handle) = app.state::<House>().handle().await else {
        failed(app, "not-connected");
        return;
    };
    let device = settings::load(app).microphone;
    let (audio_tx, audio_rx) = mpsc::channel(256);
    let opened = tauri::async_runtime::spawn_blocking(move || {
        let mut mic = Microphone::new(device);
        mic.start(audio_tx).map(|()| mic)
    })
    .await;
    let mic = match opened {
        Ok(Ok(m)) => Arc::new(Mutex::new(m)),
        _ => {
            failed(app, "microphone");
            set(app, State::Idle);
            return;
        }
    };
    set(app, State::Listening(mic.clone()));
    let (tx, rx) = mpsc::channel(64);
    if !handle
        .send(Request::Speech {
            audio: audio_rx,
            events: tx,
        })
        .await
    {
        stop_mic(&mic);
        set(app, State::Idle);
        return;
    }
    follow_turn(app.clone(), rx, Some(mic));
}

/// A turn that the wake word started: its audio comes from the gate, not a new microphone.
pub async fn start_from_wake<R: Runtime>(
    app: &AppHandle<R>,
    audio: mpsc::Receiver<Vec<i16>>,
) -> bool {
    if crate::surface_cmds::muted(app) {
        return false;
    }
    let Some(handle) = app.state::<House>().handle().await else {
        return false;
    };
    let (tx, rx) = mpsc::channel(64);
    if !handle.send(Request::Speech { audio, events: tx }).await {
        return false;
    }
    set(app, State::Thinking);
    let _ = app.emit(VOICE, Phase::Listening);
    follow_turn(app.clone(), rx, None);
    true
}

fn failed<R: Runtime>(app: &AppHandle<R>, code: &str) {
    let _ = app.emit(TURN, TurnUpdate::Failed { code: code.into() });
}

/// Follow a turn's events to the window, close the microphone when speech ends, and play the
/// reply. Returns to idle when the turn and its speech are both over.
pub fn follow_turn<R: Runtime>(
    app: AppHandle<R>,
    mut rx: mpsc::Receiver<TurnEvent>,
    mic: Option<Arc<Mutex<Microphone>>>,
) {
    tauri::async_runtime::spawn(async move {
        let mut speech: Option<tauri::async_runtime::JoinHandle<()>> = None;
        while let Some(e) = rx.recv().await {
            match e {
                TurnEvent::Listening | TurnEvent::HeardSpeech => {}
                TurnEvent::SpeechEnded => {
                    if let Some(m) = &mic {
                        stop_mic(m);
                    }
                    if matches!(*lock(&app.state::<Voice>()), State::Listening(_)) {
                        set(&app, State::Thinking);
                    }
                }
                TurnEvent::Transcript(text) => {
                    let _ = app.emit(TURN, TurnUpdate::Heard { text });
                }
                TurnEvent::Reply { text, .. } => {
                    let _ = app.emit(TURN, TurnUpdate::Reply { text: text.clone() });
                    let _ = app.emit(crate::events::REPLY, crate::events::Reply { text });
                }
                TurnEvent::PlayAudio(url) => {
                    if let Some(m) = &mic {
                        stop_mic(m);
                    }
                    let app2 = app.clone();
                    speech = Some(tauri::async_runtime::spawn(async move {
                        play(&app2, url).await
                    }));
                }
                TurnEvent::Failed { code, .. } => failed(&app, &code),
                TurnEvent::Finished => break,
            }
        }
        if let Some(m) = &mic {
            stop_mic(m);
        }
        if let Some(s) = speech {
            let _ = s.await;
        }
        set(&app, State::Idle);
    });
}

async fn play<R: Runtime>(app: &AppHandle<R>, url: url::Url) {
    // Muted: the reply is shown, not spoken.
    if crate::surface_cmds::muted(app) {
        return;
    }
    let Some(http) = app.state::<House>().http().await else {
        return;
    };
    // The audio URL needs no token (spike D-0, section 4).
    let Ok(mut resp) = http.get(url).send().await else {
        failed(app, "speech-unavailable");
        return;
    };
    if !resp.status().is_success() {
        failed(app, "speech-unavailable");
        return;
    }
    let (tx, rx) = mpsc::channel(64);
    let device = settings::load(app).speaker;
    let started =
        tauri::async_runtime::spawn_blocking(move || Playback::start(device.as_deref(), rx)).await;
    let Ok(Ok(playback)) = started else {
        failed(app, "speaker");
        return;
    };
    let playback = Arc::new(playback);
    set(app, State::Speaking(playback.clone()));
    let pump = tauri::async_runtime::spawn(async move {
        while let Ok(Some(chunk)) = resp.chunk().await {
            if tx.send(chunk).await.is_err() {
                break;
            }
        }
    });
    let _ = playback.finished().await;
    pump.abort();
}
