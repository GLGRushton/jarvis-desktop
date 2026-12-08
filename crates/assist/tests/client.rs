//! Cards D-2, D-3 and D-4 against a scripted fake Home Assistant.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod fake;

use std::time::Duration;

use fake::{FakeHa, Run, Script, CORE_SLUG, GOOD_TOKEN, INGRESS_URL, REFRESHED_TOKEN};
use jarvis_assist::{
    server, spawn, CommandError, Credential, Handle, Request, Server, Status, TokenSource,
    TurnEvent, TurnOptions,
};
use serde_json::{json, Map, Value};
use tokio::sync::mpsc;

const WAIT: Duration = Duration::from_secs(10);

fn long_lived(token: &str) -> TokenSource {
    TokenSource::new(Credential::LongLived {
        token: token.into(),
    })
}

fn oauth() -> TokenSource {
    TokenSource::new(Credential::OAuth {
        client_id: "http://127.0.0.1:5000/".into(),
        refresh_token: "TEST-REFRESH-TOKEN-NOT-REAL".into(),
    })
}

fn opts() -> TurnOptions {
    TurnOptions {
        pipeline: Some("p1".into()),
        speak: true,
        ..TurnOptions::default()
    }
}

fn start(addrs: &[String], tokens: TokenSource, opts: TurnOptions) -> Handle {
    let server = Server::parse(addrs).unwrap();
    let tls = server::tls_config(None).unwrap();
    spawn(server, tokens, tls, opts, 42).unwrap()
}

async fn status_becomes(h: &Handle, want: Status) {
    let mut rx = h.status();
    let got = tokio::time::timeout(WAIT, rx.wait_for(|s| *s == want))
        .await
        .is_ok();
    assert!(
        got,
        "status never became {want:?}; it is {:?}",
        *rx.borrow()
    );
}

async fn collect(mut rx: mpsc::Receiver<TurnEvent>) -> Vec<TurnEvent> {
    let mut out = Vec::new();
    loop {
        let e = tokio::time::timeout(WAIT, rx.recv())
            .await
            .expect("turn hung")
            .expect("channel closed early");
        let done = e == TurnEvent::Finished;
        out.push(e);
        if done {
            return out;
        }
    }
}

async fn text_turn(h: &Handle, text: &str) -> Vec<TurnEvent> {
    let (tx, rx) = mpsc::channel(32);
    assert!(
        h.send(Request::Text {
            text: text.into(),
            events: tx
        })
        .await
    );
    collect(rx).await
}

// ---- D-2: the connection and an honest status ----

#[tokio::test]
async fn the_right_token_connects() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
}

#[tokio::test]
async fn a_wrong_token_shows_signed_out_not_offline() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived("TEST-WRONG-TOKEN"), opts());
    status_becomes(&h, Status::SignedOut).await;
    // It does not hammer a refused login.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(ha.seen().connections, 1);
    let events = text_turn(&h, "hello").await;
    assert!(matches!(&events[0], TurnEvent::Failed { code, .. } if code == "signed-out"));
}

#[tokio::test]
async fn nothing_listening_is_unreachable() {
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", free.local_addr().unwrap());
    drop(free);
    let h = start(&[url], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Unreachable).await;
}

#[tokio::test]
async fn a_403_on_the_upgrade_is_a_refused_certificate() {
    let ha = FakeHa::start(Script {
        refuse_upgrade: true,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::CertificateRefused).await;
}

#[tokio::test]
async fn a_refused_refresh_is_signed_out() {
    let ha = FakeHa::start(Script {
        refresh: None,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], oauth(), opts());
    status_becomes(&h, Status::SignedOut).await;
    assert_eq!(
        ha.seen().connections,
        0,
        "no socket is opened without a token"
    );
}

#[tokio::test]
async fn a_refresh_repeats_the_client_id_and_signs_in_with_the_new_token() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], oauth(), opts());
    status_becomes(&h, Status::Connected).await;
    let seen = ha.seen();
    let form = &seen.refreshes[0];
    assert!(form.contains(&("grant_type".into(), "refresh_token".into())));
    assert!(form.contains(&("client_id".into(), "http://127.0.0.1:5000/".into())));
    assert_eq!(seen.tokens, [REFRESHED_TOKEN]);
}

#[tokio::test]
async fn the_second_address_is_used_when_the_first_is_unreachable() {
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let dead = format!("http://{}", free.local_addr().unwrap());
    drop(free);
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[dead, ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
}

#[tokio::test]
async fn a_dropped_connection_reconnects() {
    let ha = FakeHa::start(Script {
        run: Run::DropMidTurn,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "hello").await;
    assert_eq!(
        events.last(),
        Some(&TurnEvent::Finished),
        "a dropped turn still finishes: {events:?}"
    );
    assert!(events
        .iter()
        .any(|e| matches!(e, TurnEvent::Failed { code, .. } if code == "connection-lost")));
    ha.script.lock().unwrap().run = Run::Reply("Back.");
    status_becomes(&h, Status::Connected).await;
    let start = std::time::Instant::now();
    while ha.seen().connections < 2 {
        assert!(start.elapsed() < WAIT, "never reconnected");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

// ---- D-4: typed turns ----

#[tokio::test]
async fn a_typed_turn_round_trips() {
    let ha = FakeHa::start(Script {
        run: Run::Reply("The kettle is on."),
        ..Script::default()
    })
    .await;
    let h = start(
        &[ha.url()],
        long_lived(GOOD_TOKEN),
        TurnOptions {
            speak: false,
            ..opts()
        },
    );
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "is the kettle on").await;
    assert_eq!(
        events,
        [
            TurnEvent::Reply {
                text: "The kettle is on.".into(),
                continue_conversation: false
            },
            TurnEvent::Finished
        ]
    );
    let seen = ha.seen();
    let cmd = seen
        .commands
        .iter()
        .find(|c| c["type"] == "assist_pipeline/run")
        .unwrap();
    assert_eq!(cmd["start_stage"], "intent");
    assert_eq!(cmd["end_stage"], "intent");
    assert_eq!(cmd["input"]["text"], "is the kettle on");
    assert_eq!(cmd["pipeline"], "p1");
    assert!(cmd.get("device_id").is_none());
}

#[tokio::test]
async fn the_next_turn_continues_the_conversation() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    text_turn(&h, "one").await;
    text_turn(&h, "two").await;
    assert!(h.send(Request::NewConversation).await);
    text_turn(&h, "three").await;
    let seen = ha.seen();
    let runs: Vec<_> = seen
        .commands
        .iter()
        .filter(|c| c["type"] == "assist_pipeline/run")
        .collect();
    assert!(runs[0].get("conversation_id").is_none());
    assert_eq!(runs[1]["conversation_id"], "CONV1");
    assert!(runs[2].get("conversation_id").is_none());
}

#[tokio::test]
async fn speech_audio_is_offered_at_tts_end_with_an_absolute_url() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "hello").await;
    let want = format!("{}/api/tts_proxy/t.mp3", ha.url());
    assert!(
        events
            .iter()
            .any(|e| matches!(e, TurnEvent::PlayAudio(u) if u.as_str() == want)),
        "{events:?}"
    );
}

#[tokio::test]
async fn streamed_speech_is_offered_before_the_reply_text() {
    let ha = FakeHa::start(Script {
        stream_response: true,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "hello").await;
    let play = events
        .iter()
        .position(|e| matches!(e, TurnEvent::PlayAudio(_)))
        .unwrap();
    let reply = events
        .iter()
        .position(|e| matches!(e, TurnEvent::Reply { .. }))
        .unwrap();
    assert!(play < reply, "{events:?}");
    assert_eq!(
        events
            .iter()
            .filter(|e| matches!(e, TurnEvent::PlayAudio(_)))
            .count(),
        1
    );
}

#[tokio::test]
async fn a_failed_result_ends_the_turn() {
    let ha = FakeHa::start(Script {
        run: Run::NotFound,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "hello").await;
    assert!(matches!(&events[0], TurnEvent::Failed { code, .. } if code == "pipeline-not-found"));
    assert_eq!(events.last(), Some(&TurnEvent::Finished));
}

#[tokio::test]
async fn a_late_timeout_error_after_run_end_is_reported() {
    let ha = FakeHa::start(Script {
        run: Run::LateTimeout,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let events = text_turn(&h, "hello").await;
    assert!(
        events
            .iter()
            .any(|e| matches!(e, TurnEvent::Failed { code, .. } if code == "timeout")),
        "{events:?}"
    );
}

// ---- D-3: spoken turns ----

#[tokio::test]
async fn spoken_frames_are_prefixed_held_audio_is_sent_and_the_end_frame_follows() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let (audio_tx, audio_rx) = mpsc::channel(64);
    let (tx, rx) = mpsc::channel(64);
    for i in 0..3i16 {
        audio_tx.send(vec![i; 320]).await.unwrap();
    }
    assert!(
        h.send(Request::Speech {
            audio: audio_rx,
            events: tx
        })
        .await
    );
    tokio::time::sleep(Duration::from_millis(200)).await;
    audio_tx.send(vec![7; 320]).await.unwrap();
    // The second press: the app closes the channel.
    drop(audio_tx);
    let events = collect(rx).await;
    assert_eq!(events[0], TurnEvent::Listening);
    assert!(events.contains(&TurnEvent::HeardSpeech));
    assert!(events.contains(&TurnEvent::Transcript("synthetic words".into())));
    assert!(events.iter().any(|e| matches!(e, TurnEvent::Reply { .. })));
    assert_eq!(events.last(), Some(&TurnEvent::Finished));
    let seen = ha.seen();
    assert_eq!(seen.frames.len(), 5, "three held frames, one live, one end");
    assert!(
        seen.frames.iter().all(|f| f[0] == 1),
        "every frame starts with the handler byte"
    );
    assert_eq!(seen.frames[0].len(), 1 + 640);
    assert_eq!(&seen.frames[0][1..3], &[0, 0]);
    assert_eq!(&seen.frames[3][1..3], &[7, 0]);
    assert_eq!(
        seen.frames[4],
        vec![1],
        "the end frame is the handler byte alone"
    );
    let cmd = seen
        .commands
        .iter()
        .find(|c| c["type"] == "assist_pipeline/run")
        .unwrap();
    assert_eq!(cmd["start_stage"], "stt");
    assert_eq!(cmd["input"]["sample_rate"], 16000);
}

#[tokio::test]
async fn an_error_event_returns_to_idle_and_the_next_turn_works() {
    let ha = FakeHa::start(Script {
        run: Run::StageError("stt-no-text-recognized"),
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let (events, _audio) = speech_turn_closed(&h).await;
    assert!(events
        .iter()
        .any(|e| matches!(e, TurnEvent::Failed { code, .. } if code == "stt-no-text-recognized")));
    assert_eq!(events.last(), Some(&TurnEvent::Finished));
    ha.script.lock().unwrap().run = Run::Reply("Fine.");
    let events = text_turn(&h, "again").await;
    assert!(events
        .iter()
        .any(|e| matches!(e, TurnEvent::Reply { text, .. } if text == "Fine.")));
}

async fn speech_turn_closed(h: &Handle) -> (Vec<TurnEvent>, ()) {
    let (audio_tx, audio_rx) = mpsc::channel(64);
    let (tx, rx) = mpsc::channel(64);
    audio_tx.send(vec![1; 320]).await.unwrap();
    audio_tx.send(vec![2; 320]).await.unwrap();
    drop(audio_tx);
    assert!(
        h.send(Request::Speech {
            audio: audio_rx,
            events: tx
        })
        .await
    );
    (collect(rx).await, ())
}

#[tokio::test]
async fn silence_is_ended_by_the_no_speech_cap() {
    let ha = FakeHa::start(Script {
        run: Run::NeverHear,
        ..Script::default()
    })
    .await;
    let o = TurnOptions {
        no_speech_cap: Duration::from_millis(300),
        ..opts()
    };
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), o);
    status_becomes(&h, Status::Connected).await;
    let (audio_tx, audio_rx) = mpsc::channel(64);
    let (tx, rx) = mpsc::channel(64);
    assert!(
        h.send(Request::Speech {
            audio: audio_rx,
            events: tx
        })
        .await
    );
    // The microphone stays open; only the cap can end this.
    audio_tx.send(vec![0; 320]).await.unwrap();
    let events = collect(rx).await;
    assert_eq!(events.last(), Some(&TurnEvent::Finished));
    assert_eq!(ha.seen().frames.last(), Some(&vec![1u8]));
    drop(audio_tx);
}

// ---- D-6: one command and its result ----

fn fields(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

#[tokio::test]
async fn a_command_returns_its_result_and_the_address_in_use() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    assert_eq!(
        h.base().map(|u| u.to_string()),
        Some(format!("{}/", ha.url()))
    );
    let info = h
        .command(
            "supervisor/ingress/info",
            fields(json!({"slug": CORE_SLUG})),
            WAIT,
        )
        .await
        .unwrap();
    assert_eq!(info["ingress_url"], INGRESS_URL);
    assert_eq!(info["state"], "started");
    let made = h
        .command(
            "supervisor/ingress/session",
            fields(json!({"slug": CORE_SLUG})),
            WAIT,
        )
        .await
        .unwrap();
    let session = made["session"].as_str().unwrap().to_owned();
    let valid = h
        .command(
            "supervisor/ingress/validate_session",
            fields(json!({"session": session})),
            WAIT,
        )
        .await;
    assert_eq!(valid, Ok(Value::Null));
    let sent = ha.seen().commands.clone();
    let last = sent.last().unwrap();
    assert_eq!(last["type"], "supervisor/ingress/validate_session");
    assert_eq!(last["session"], session.as_str());
    assert!(last["id"].as_u64().is_some());
}

#[tokio::test]
async fn a_refused_command_is_a_value_and_the_connection_carries_on() {
    let ha = FakeHa::start(Script {
        ingress_allowed: false,
        ..Script::default()
    })
    .await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let got = h
        .command(
            "supervisor/ingress/session",
            fields(json!({"slug": CORE_SLUG})),
            WAIT,
        )
        .await;
    let Err(CommandError::Failed(e)) = got else {
        panic!("not refused: {got:?}");
    };
    assert_eq!(e.code, "unauthorized");
    let bad = h
        .command(
            "supervisor/ingress/validate_session",
            fields(json!({"session": "TEST-UNKNOWN-SESSION"})),
            WAIT,
        )
        .await;
    assert!(matches!(bad, Err(CommandError::Failed(e)) if e.code == "unknown_error"));
    // Still the same connection, and turns still work.
    let events = text_turn(&h, "hello").await;
    assert!(
        events
            .iter()
            .any(|e| matches!(e, TurnEvent::Reply { text, .. } if text == "Certainly.")),
        "{events:?}"
    );
    assert_eq!(ha.seen().connections, 1);
}

#[tokio::test]
async fn a_command_with_no_answer_times_out_and_the_next_one_works() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived(GOOD_TOKEN), opts());
    status_becomes(&h, Status::Connected).await;
    let got = h
        .command("supervisor/never", Map::new(), Duration::from_millis(300))
        .await;
    assert_eq!(got, Err(CommandError::Timeout));
    let panels = h.command("get_panels", Map::new(), WAIT).await.unwrap();
    assert_eq!(panels[CORE_SLUG]["config"]["addon"], CORE_SLUG);
    assert_eq!(ha.seen().connections, 1);
}

#[tokio::test]
async fn commands_fail_fast_when_signed_out_or_unreachable() {
    let ha = FakeHa::start(Script::default()).await;
    let h = start(&[ha.url()], long_lived("TEST-WRONG-TOKEN"), opts());
    status_becomes(&h, Status::SignedOut).await;
    assert_eq!(h.base(), None);
    let got = h.command("get_panels", Map::new(), WAIT).await;
    assert_eq!(got, Err(CommandError::SignedOut));

    let h = start(
        &["http://127.0.0.1:9".into()],
        long_lived(GOOD_TOKEN),
        opts(),
    );
    status_becomes(&h, Status::Unreachable).await;
    let got = h.command("get_panels", Map::new(), WAIT).await;
    assert_eq!(got, Err(CommandError::NotConnected));
}
