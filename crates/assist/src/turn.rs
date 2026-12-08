//! One Assist turn on a signed-in connection: typed (card D-4) or spoken (card D-3).

use std::time::Duration;

use tokio::sync::mpsc;
use tokio::time::Instant;
use url::Url;

use crate::conn::{Connection, Received};
use crate::protocol::{self, HaError, Incoming, PipelineEvent, TtsOutput, TurnInput};
use crate::status::ConnectError;

/// A conversation continues if the next turn starts within this of the last one (Home
/// Assistant's own idle limit, `helpers/chat_session.py`).
pub const CONVERSATION_IDLE: Duration = Duration::from_secs(300);
/// End the speech ourselves if Home Assistant has heard nothing by then: silence alone never
/// ends a run (spike D-0, 3.3).
pub const NO_SPEECH_CAP: Duration = Duration::from_secs(8);
/// End the speech ourselves after this much, whatever Home Assistant has heard.
pub const SPEECH_CAP: Duration = Duration::from_secs(15);
/// The run timeout Home Assistant is given, in seconds; its default is 300.
pub const RUN_TIMEOUT_S: u32 = 60;
/// After `run-end`, how long a late `error` (the run timeout) is still accepted.
const LATE_ERROR_GRACE: Duration = Duration::from_millis(250);

/// What the app hears about a turn, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TurnEvent {
    /// The run has opened and audio is going to Home Assistant.
    Listening,
    /// Home Assistant's voice detection heard speech start.
    HeardSpeech,
    /// Speech is over; the app may close the microphone.
    SpeechEnded,
    /// What Home Assistant heard.
    Transcript(String),
    /// The reply text.
    Reply {
        text: String,
        continue_conversation: bool,
    },
    /// Play this audio now (MP3). Sent once, as early as Home Assistant allows. The microphone
    /// stays closed while it plays (design lesson 6).
    PlayAudio(Url),
    /// The turn failed. A code from Home Assistant, or `connection-lost`.
    Failed { code: String, message: String },
    /// The turn is over; the app returns to idle. Always the last event.
    Finished,
}

/// The conversation to continue, if it is still fresh.
#[derive(Debug, Default, Clone)]
pub struct Conversation {
    id: Option<String>,
    last_used: Option<Instant>,
}

impl Conversation {
    pub fn current(&self) -> Option<&str> {
        match (self.id.as_deref(), self.last_used) {
            (Some(id), Some(t)) if t.elapsed() < CONVERSATION_IDLE => Some(id),
            _ => None,
        }
    }

    /// Adopt whatever Home Assistant says: an expired id is replaced by a fresh one.
    fn adopt(&mut self, id: Option<String>) {
        if id.is_some() {
            self.id = id;
        }
        self.last_used = Some(Instant::now());
    }

    pub fn forget(&mut self) {
        *self = Self::default();
    }
}

/// How a turn is run.
#[derive(Debug, Clone)]
pub struct TurnOptions {
    /// The Jarvis pipeline's id; `None` uses the person's preferred pipeline.
    pub pipeline: Option<String>,
    /// Ask Home Assistant for speech as well as text.
    pub speak: bool,
    /// End the speech if nothing has been heard by then.
    pub no_speech_cap: Duration,
    /// End the speech after this much in all.
    pub speech_cap: Duration,
}

impl Default for TurnOptions {
    fn default() -> Self {
        Self {
            pipeline: None,
            speak: true,
            no_speech_cap: NO_SPEECH_CAP,
            speech_cap: SPEECH_CAP,
        }
    }
}

struct Speech {
    audio: Option<mpsc::Receiver<Vec<i16>>>,
    handler: Option<u8>,
    held: Vec<Vec<i16>>,
    /// The app closed the audio channel (a second press) before the handler was known.
    end_requested: bool,
    ended: bool,
    heard: bool,
    started: Instant,
}

impl Speech {
    fn new(audio: mpsc::Receiver<Vec<i16>>) -> Self {
        Self {
            audio: Some(audio),
            handler: None,
            held: Vec::new(),
            end_requested: false,
            ended: false,
            heard: false,
            started: Instant::now(),
        }
    }

    fn cap(&self, opts: &TurnOptions) -> Instant {
        let cap = if self.heard {
            opts.speech_cap
        } else {
            opts.no_speech_cap
        };
        self.started + cap
    }
}

/// Run one turn. `audio` is `Some` for a spoken turn: frames of 16 kHz mono PCM from the moment
/// of the press, and the app closes it to end the speech. Returns `Err` only when the connection
/// was lost; the app has then already had `Failed` and `Finished`.
pub async fn run(
    conn: &mut Connection,
    text: Option<String>,
    audio: Option<mpsc::Receiver<Vec<i16>>>,
    opts: &TurnOptions,
    conversation: &mut Conversation,
    events: &mpsc::Sender<TurnEvent>,
) -> Result<(), ConnectError> {
    let input = match (&text, &audio) {
        (Some(t), _) => TurnInput::Text(t.clone()),
        (None, _) => TurnInput::Speech,
    };
    let mut speech = audio.map(Speech::new);
    let id = conn.next_id();
    let cmd = protocol::run_command(
        id,
        &input,
        opts.speak,
        opts.pipeline.as_deref(),
        conversation.current(),
        RUN_TIMEOUT_S,
    );
    if conn.send_json(&cmd).await.is_err() {
        return lost(events).await;
    }
    let mut tts: Option<TtsOutput> = None;
    let mut played = false;
    let mut failed = false;
    let overall = Instant::now() + Duration::from_secs(u64::from(RUN_TIMEOUT_S) + 5);
    let mut run_ended: Option<Instant> = None;

    loop {
        let wake_at = match (&run_ended, &speech) {
            (Some(t), _) => *t + LATE_ERROR_GRACE,
            (None, Some(s)) if !s.ended && s.handler.is_some() => s.cap(opts).min(overall),
            _ => overall,
        };
        let audio_open = speech
            .as_ref()
            .is_some_and(|s| s.audio.is_some() && !s.ended);
        tokio::select! {
            received = conn.recv() => {
                let msg = match received {
                    Received::Message(m) => m,
                    Received::Closed => return lost(events).await,
                };
                match msg {
                    Incoming::Result { id: rid, success: false, error, .. } if rid == id => {
                        let e = error.unwrap_or(HaError { code: "unknown".into(), message: String::new() });
                        emit(events, TurnEvent::Failed { code: e.code, message: e.message }).await;
                        break;
                    }
                    Incoming::Event { id: rid, event } if rid == id => {
                        if run_ended.is_some() {
                            if let PipelineEvent::Error(e) = event {
                                if !failed {
                                    emit(events, TurnEvent::Failed { code: e.code, message: e.message }).await;
                                }
                            }
                            break;
                        }
                        match event {
                            PipelineEvent::RunStart { conversation_id, stt_handler, tts: t } => {
                                conversation.adopt(conversation_id);
                                tts = t;
                                if let Some(s) = speech.as_mut() {
                                    let Some(h) = stt_handler else {
                                        emit(events, TurnEvent::Failed { code: "no-audio-handler".into(), message: String::new() }).await;
                                        break;
                                    };
                                    s.handler = Some(h);
                                    s.started = Instant::now();
                                    emit(events, TurnEvent::Listening).await;
                                    for frame in std::mem::take(&mut s.held) {
                                        if conn.send_binary(protocol::audio_frame(h, &frame)).await.is_err() {
                                            return lost(events).await;
                                        }
                                    }
                                    if s.end_requested && end_speech(conn, s).await.is_err() {
                                        return lost(events).await;
                                    }
                                }
                            }
                            PipelineEvent::SttVadStart => {
                                if let Some(s) = speech.as_mut() { s.heard = true; }
                                emit(events, TurnEvent::HeardSpeech).await;
                            }
                            PipelineEvent::SttVadEnd => {
                                // Home Assistant decides the speech is over; frames after this go nowhere.
                                if let Some(s) = speech.as_mut() { s.ended = true; s.audio = None; }
                                emit(events, TurnEvent::SpeechEnded).await;
                            }
                            PipelineEvent::SttEnd { text } => {
                                if let Some(s) = speech.as_mut() {
                                    if !s.ended { s.ended = true; s.audio = None; emit(events, TurnEvent::SpeechEnded).await; }
                                }
                                emit(events, TurnEvent::Transcript(text)).await;
                            }
                            PipelineEvent::IntentProgress { tts_start_streaming: true } => {
                                if let Some(t) = tts.as_ref().filter(|t| t.stream_response && !played) {
                                    if let Some(url) = crate::server::absolute(conn.base(), &t.url) {
                                        played = true;
                                        emit(events, TurnEvent::PlayAudio(url)).await;
                                    }
                                }
                            }
                            PipelineEvent::IntentEnd { speech: reply, conversation_id, continue_conversation } => {
                                conversation.adopt(conversation_id);
                                emit(events, TurnEvent::Reply { text: reply, continue_conversation }).await;
                            }
                            PipelineEvent::TtsEnd { url } => {
                                let path = url.or_else(|| tts.as_ref().map(|t| t.url.clone()));
                                if let Some(url) = path.filter(|_| !played).and_then(|p| crate::server::absolute(conn.base(), &p)) {
                                    played = true;
                                    emit(events, TurnEvent::PlayAudio(url)).await;
                                }
                            }
                            PipelineEvent::Error(e) => {
                                failed = true;
                                if let Some(s) = speech.as_mut() { s.ended = true; s.audio = None; }
                                emit(events, TurnEvent::Failed { code: e.code, message: e.message }).await;
                            }
                            PipelineEvent::RunEnd => {
                                run_ended = Some(Instant::now());
                            }
                            PipelineEvent::IntentProgress { .. } | PipelineEvent::Other => {}
                        }
                    }
                    _ => {}
                }
            }
            frame = recv_audio(&mut speech), if audio_open => {
                let Some(s) = speech.as_mut() else { continue };
                match (frame, s.handler) {
                    (Some(f), Some(h)) => {
                        if conn.send_binary(protocol::audio_frame(h, &f)).await.is_err() {
                            return lost(events).await;
                        }
                    }
                    (Some(f), None) => s.held.push(f),
                    (None, Some(_)) => {
                        if end_speech(conn, s).await.is_err() {
                            return lost(events).await;
                        }
                    }
                    (None, None) => { s.end_requested = true; s.audio = None; }
                }
            }
            () = tokio::time::sleep_until(wake_at) => {
                if run_ended.is_some() {
                    break;
                }
                if Instant::now() >= overall {
                    emit(events, TurnEvent::Failed { code: "timeout".into(), message: String::new() }).await;
                    break;
                }
                if let Some(s) = speech.as_mut() {
                    if end_speech(conn, s).await.is_err() {
                        return lost(events).await;
                    }
                }
            }
        }
    }
    emit(events, TurnEvent::Finished).await;
    Ok(())
}

async fn recv_audio(speech: &mut Option<Speech>) -> Option<Vec<i16>> {
    match speech.as_mut().and_then(|s| s.audio.as_mut()) {
        Some(rx) => rx.recv().await,
        None => std::future::pending().await,
    }
}

/// Send the end-of-audio frame once.
async fn end_speech(conn: &mut Connection, s: &mut Speech) -> Result<(), ConnectError> {
    if s.ended {
        return Ok(());
    }
    s.ended = true;
    s.audio = None;
    match s.handler {
        Some(h) => conn.send_binary(protocol::audio_frame(h, &[])).await,
        None => Ok(()),
    }
}

async fn emit(events: &mpsc::Sender<TurnEvent>, e: TurnEvent) {
    // The app may have stopped listening (the window closed); the turn still finishes cleanly.
    let _ = events.send(e).await;
}

async fn lost(events: &mpsc::Sender<TurnEvent>) -> Result<(), ConnectError> {
    emit(
        events,
        TurnEvent::Failed {
            code: "connection-lost".into(),
            message: String::new(),
        },
    )
    .await;
    emit(events, TurnEvent::Finished).await;
    Err(ConnectError::Unreachable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn a_conversation_lapses_after_five_idle_minutes() {
        let mut c = Conversation::default();
        assert_eq!(c.current(), None);
        c.adopt(Some("C1".into()));
        tokio::time::advance(Duration::from_secs(299)).await;
        assert_eq!(c.current(), Some("C1"));
        c.adopt(None);
        tokio::time::advance(Duration::from_secs(299)).await;
        assert_eq!(c.current(), Some("C1"), "a turn keeps it fresh");
        tokio::time::advance(Duration::from_secs(2)).await;
        assert_eq!(c.current(), None);
    }

    #[tokio::test]
    async fn a_new_conversation_forgets_the_old_one() {
        let mut c = Conversation::default();
        c.adopt(Some("C1".into()));
        c.forget();
        assert_eq!(c.current(), None);
    }
}
