//! Home Assistant's WebSocket messages, as far as Jarvis Desk uses them (spike D-0, section 3).

use serde_json::{json, Value};

/// A text message from Home Assistant.
#[derive(Debug, Clone, PartialEq)]
pub enum Incoming {
    AuthRequired,
    AuthOk,
    AuthInvalid,
    /// The reply to a command. A failed `assist_pipeline/run` comes back here, with no events.
    Result {
        id: u64,
        success: bool,
        error: Option<HaError>,
        /// The command's answer (`null` when it has none).
        result: Value,
    },
    Event {
        id: u64,
        event: PipelineEvent,
    },
    Pong {
        id: u64,
    },
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HaError {
    pub code: String,
    pub message: String,
}

/// Where the reply's speech can be fetched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TtsOutput {
    /// A path on the Home Assistant, such as `/api/tts_proxy/<token>.mp3`. It needs no token.
    pub url: String,
    /// True when the agent and the speech engine both stream, so the URL can be fetched before
    /// the reply is complete.
    pub stream_response: bool,
}

/// One event of a pipeline run.
#[derive(Debug, Clone, PartialEq)]
pub enum PipelineEvent {
    RunStart {
        conversation_id: Option<String>,
        /// The prefix byte for audio frames; `None` for a typed turn.
        stt_handler: Option<u8>,
        tts: Option<TtsOutput>,
    },
    SttVadStart,
    SttVadEnd,
    SttEnd {
        text: String,
    },
    IntentProgress {
        tts_start_streaming: bool,
    },
    IntentEnd {
        speech: String,
        conversation_id: Option<String>,
        continue_conversation: bool,
    },
    TtsEnd {
        url: Option<String>,
    },
    RunEnd,
    Error(HaError),
    /// An event this client does not act on (`stt-start`, `intent-start`, `tts-start`, ...).
    Other,
}

pub fn parse(text: &str) -> Incoming {
    let Ok(v) = serde_json::from_str::<Value>(text) else {
        return Incoming::Other;
    };
    let id = v["id"].as_u64().unwrap_or(0);
    match v["type"].as_str() {
        Some("auth_required") => Incoming::AuthRequired,
        Some("auth_ok") => Incoming::AuthOk,
        Some("auth_invalid") => Incoming::AuthInvalid,
        Some("pong") => Incoming::Pong { id },
        Some("result") => Incoming::Result {
            id,
            success: v["success"].as_bool().unwrap_or(false),
            error: ha_error(&v["error"]),
            result: v["result"].clone(),
        },
        Some("event") => Incoming::Event {
            id,
            event: pipeline_event(&v["event"]),
        },
        _ => Incoming::Other,
    }
}

fn ha_error(v: &Value) -> Option<HaError> {
    if v.is_null() {
        return None;
    }
    Some(HaError {
        code: v["code"].as_str().unwrap_or("unknown").to_owned(),
        message: v["message"].as_str().unwrap_or_default().to_owned(),
    })
}

fn string(v: &Value) -> Option<String> {
    v.as_str().map(str::to_owned)
}

fn pipeline_event(e: &Value) -> PipelineEvent {
    let d = &e["data"];
    match e["type"].as_str() {
        Some("run-start") => PipelineEvent::RunStart {
            conversation_id: string(&d["conversation_id"]),
            stt_handler: d["runner_data"]["stt_binary_handler_id"]
                .as_u64()
                .and_then(|n| u8::try_from(n).ok()),
            tts: d["tts_output"]["url"].as_str().map(|url| TtsOutput {
                url: url.to_owned(),
                stream_response: d["tts_output"]["stream_response"]
                    .as_bool()
                    .unwrap_or(false),
            }),
        },
        Some("stt-vad-start") => PipelineEvent::SttVadStart,
        Some("stt-vad-end") => PipelineEvent::SttVadEnd,
        Some("stt-end") => PipelineEvent::SttEnd {
            text: string(&d["stt_output"]["text"]).unwrap_or_default(),
        },
        Some("intent-progress") => PipelineEvent::IntentProgress {
            tts_start_streaming: d["tts_start_streaming"].as_bool().unwrap_or(false),
        },
        Some("intent-end") => {
            let out = &d["intent_output"];
            PipelineEvent::IntentEnd {
                speech: string(&out["response"]["speech"]["plain"]["speech"]).unwrap_or_default(),
                conversation_id: string(&out["conversation_id"]),
                continue_conversation: out["continue_conversation"].as_bool().unwrap_or(false),
            }
        }
        Some("tts-end") => PipelineEvent::TtsEnd {
            url: string(&d["tts_output"]["url"]),
        },
        Some("run-end") => PipelineEvent::RunEnd,
        Some("error") => PipelineEvent::Error(ha_error(d).unwrap_or(HaError {
            code: "unknown".into(),
            message: String::new(),
        })),
        _ => PipelineEvent::Other,
    }
}

/// What a turn starts from.
#[derive(Debug, Clone)]
pub enum TurnInput {
    /// Speech at 16 kHz, mono, 16-bit.
    Speech,
    /// Typed text.
    Text(String),
}

/// The `assist_pipeline/run` command. No `device_id`: the core then treats the turn as the
/// signed-in person's session.
pub fn run_command(
    id: u64,
    input: &TurnInput,
    speak: bool,
    pipeline: Option<&str>,
    conversation_id: Option<&str>,
    timeout_s: u32,
) -> Value {
    let (start_stage, input) = match input {
        TurnInput::Speech => ("stt", json!({ "sample_rate": crate::SAMPLE_RATE })),
        TurnInput::Text(text) => ("intent", json!({ "text": text })),
    };
    let mut cmd = json!({
        "id": id,
        "type": "assist_pipeline/run",
        "start_stage": start_stage,
        "end_stage": if speak { "tts" } else { "intent" },
        "input": input,
        "timeout": timeout_s,
    });
    if let Some(p) = pipeline {
        cmd["pipeline"] = json!(p);
    }
    if let Some(c) = conversation_id {
        cmd["conversation_id"] = json!(c);
    }
    cmd
}

/// One audio frame: the handler byte, then little-endian PCM. An empty `pcm` ends the speech.
pub fn audio_frame(handler: u8, pcm: &[i16]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(1 + pcm.len() * 2);
    frame.push(handler);
    for s in pcm {
        frame.extend_from_slice(&s.to_le_bytes());
    }
    frame
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_start_gives_the_handler_and_the_audio_url() {
        let m = r#"{"id":1,"type":"event","event":{"type":"run-start","data":{"pipeline":"p",
            "conversation_id":"C1","runner_data":{"stt_binary_handler_id":1,"timeout":300},
            "tts_output":{"token":"t.mp3","url":"/api/tts_proxy/t.mp3","mime_type":"audio/mpeg",
            "stream_response":true}}}}"#;
        assert_eq!(
            parse(m),
            Incoming::Event {
                id: 1,
                event: PipelineEvent::RunStart {
                    conversation_id: Some("C1".into()),
                    stt_handler: Some(1),
                    tts: Some(TtsOutput {
                        url: "/api/tts_proxy/t.mp3".into(),
                        stream_response: true
                    }),
                }
            }
        );
    }

    #[test]
    fn a_typed_turn_has_no_handler() {
        let m = r#"{"id":4,"type":"event","event":{"type":"run-start","data":{
            "conversation_id":"C","runner_data":{"stt_binary_handler_id":null,"timeout":60}}}}"#;
        let Incoming::Event {
            event: PipelineEvent::RunStart {
                stt_handler, tts, ..
            },
            ..
        } = parse(m)
        else {
            panic!("not a run-start");
        };
        assert_eq!((stt_handler, tts), (None, None));
    }

    #[test]
    fn intent_end_gives_the_reply() {
        let m = r#"{"id":1,"type":"event","event":{"type":"intent-end","data":{"processed_locally":false,
            "intent_output":{"response":{"speech":{"plain":{"speech":"Done.","extra_data":null}}},
            "conversation_id":"C1","continue_conversation":true}}}}"#;
        assert_eq!(
            parse(m),
            Incoming::Event {
                id: 1,
                event: PipelineEvent::IntentEnd {
                    speech: "Done.".into(),
                    conversation_id: Some("C1".into()),
                    continue_conversation: true
                }
            }
        );
    }

    #[test]
    fn a_failed_result_carries_its_error() {
        let m = r#"{"id":1,"type":"result","success":false,"error":{"code":"pipeline-not-found","message":"x"}}"#;
        let Incoming::Result { success, error, .. } = parse(m) else {
            panic!("not a result");
        };
        assert!(!success);
        assert_eq!(error.map(|e| e.code), Some("pipeline-not-found".into()));
    }

    #[test]
    fn junk_is_ignored() {
        assert_eq!(parse("not json"), Incoming::Other);
        assert_eq!(parse(r#"{"type":"something-new"}"#), Incoming::Other);
    }

    #[test]
    fn frames_carry_the_handler_byte_then_little_endian_pcm() {
        assert_eq!(audio_frame(3, &[1, -2]), vec![3, 1, 0, 0xfe, 0xff]);
        assert_eq!(audio_frame(3, &[]), vec![3]);
    }

    #[test]
    fn the_command_has_no_device_id() {
        let c = run_command(
            7,
            &TurnInput::Text("hello".into()),
            false,
            Some("p1"),
            Some("C"),
            60,
        );
        assert_eq!(c["start_stage"], "intent");
        assert_eq!(c["end_stage"], "intent");
        assert_eq!(c["input"]["text"], "hello");
        assert_eq!(c["conversation_id"], "C");
        assert!(c.get("device_id").is_none());
        let c = run_command(8, &TurnInput::Speech, true, None, None, 60);
        assert_eq!(c["input"]["sample_rate"], 16000);
        assert_eq!(c["end_stage"], "tts");
        assert!(c.get("pipeline").is_none());
    }
}
