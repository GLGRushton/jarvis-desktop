//! Card D-6 against a fake Home Assistant and ingress proxy.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod fake;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use fake::{FakeClock, FakeCommands, FakeHa, Mode, TOKEN};
use jarvis_assist::backoff::Backoff;
use jarvis_core_client::sse::{self, Invalidation, Options};
use jarvis_core_client::{AllowList, Cache, CoreClient, CoreError, IngressSession};
use serde_json::json;

const WAIT: Duration = Duration::from_secs(10);

struct Rig {
    ha: Arc<FakeHa>,
    clock: Arc<FakeClock>,
    client: Arc<CoreClient>,
    dir: PathBuf,
}

fn temp_dir(name: &str) -> PathBuf {
    let n: u64 = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos() as u64;
    let dir = std::env::temp_dir().join(format!("jarvis-core-test-{name}-{n}"));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn rig(name: &str, cap: u64) -> Rig {
    let ha = FakeHa::start().await;
    let clock = Arc::new(FakeClock::default());
    clock.advance(Duration::from_secs(1_700_000_000));
    let session = Arc::new(IngressSession::new(
        Arc::new(FakeCommands(ha.clone())),
        clock.clone(),
        None,
        "jarvis_core",
    ));
    let dir = temp_dir(name);
    let http =
        jarvis_assist::server::http_client(&jarvis_assist::server::tls_config(None).unwrap())
            .unwrap();
    let client = Arc::new(CoreClient::new(
        http,
        session,
        Some(Cache::new(dir.clone(), cap)),
        AllowList::default(),
        clock.clone(),
    ));
    Rig {
        ha,
        clock,
        client,
        dir,
    }
}

fn cookie_of(hit: &fake::Hit) -> String {
    hit.cookie.clone().unwrap_or_default()
}

// ---- the session ----

#[tokio::test]
async fn one_session_serves_many_requests_through_the_ingress_path() {
    let r = rig("reuse", 1 << 20).await;
    r.ha.route("/health.json", 200, r#"{"safeMode":false}"#);
    for _ in 0..3 {
        let got = r.client.get_json("/health.json").await.unwrap();
        assert_eq!(got.data, json!({"safeMode": false}));
        assert!(!got.stale);
    }
    let s = r.ha.sup.lock().unwrap();
    assert_eq!((s.created, s.validated, s.panel_lookups), (1, 0, 1));
    drop(s);
    let hits = r.ha.hits();
    assert_eq!(hits.len(), 3);
    assert_eq!(
        hits[0].path,
        format!("/api/hassio_ingress/{TOKEN}/health.json")
    );
    assert_eq!(cookie_of(&hits[0]), "ingress_session=TEST-SESSION-1");
}

#[tokio::test]
async fn the_session_is_checked_every_ten_minutes_and_kept() {
    let r = rig("validate", 1 << 20).await;
    r.ha.route("/health.json", 200, "{}");
    r.client.get_json("/health.json").await.unwrap();
    r.clock.advance(Duration::from_secs(9 * 60));
    r.client.session().keep_alive().await.unwrap();
    assert_eq!(r.ha.sup.lock().unwrap().validated, 0, "not due yet");
    r.clock.advance(Duration::from_secs(2 * 60));
    r.client.session().keep_alive().await.unwrap();
    let s = r.ha.sup.lock().unwrap();
    assert_eq!((s.created, s.validated), (1, 1));
}

#[tokio::test]
async fn a_lapsed_session_is_replaced_when_checked() {
    let r = rig("lapsed", 1 << 20).await;
    r.ha.route("/health.json", 200, "{}");
    r.client.get_json("/health.json").await.unwrap();
    let mut changes = r.client.session().subscribe();
    r.ha.expire_sessions();
    r.clock.advance(Duration::from_secs(11 * 60));
    r.client.get_json("/health.json").await.unwrap();
    let s = r.ha.sup.lock().unwrap();
    assert_eq!((s.created, s.validated), (2, 1));
    drop(s);
    assert!(changes.has_changed().unwrap());
    let now = changes.borrow_and_update().clone().unwrap();
    assert_eq!(now.session, "TEST-SESSION-2");
    assert_eq!(
        cookie_of(r.ha.hits().last().unwrap()),
        "ingress_session=TEST-SESSION-2"
    );
}

#[tokio::test]
async fn a_401_gets_a_new_session_and_retries_once() {
    let r = rig("401", 1 << 20).await;
    r.ha.route("/approvals.json", 200, "[]");
    r.client.get_json("/approvals.json").await.unwrap();
    r.ha.expire_sessions();
    let got = r.client.get_json("/approvals.json").await.unwrap();
    assert_eq!(got.data, json!([]));
    let hits = r.ha.hits();
    assert_eq!(hits.len(), 3);
    assert_eq!(cookie_of(&hits[1]), "ingress_session=TEST-SESSION-1");
    assert_eq!(cookie_of(&hits[2]), "ingress_session=TEST-SESSION-2");
}

// ---- what the person is told ----

#[tokio::test]
async fn statuses_say_what_happened() {
    let r = rig("status", 1 << 20).await;
    r.ha.route("/", 403, "403: Forbidden");
    r.ha.route("/gaps.json", 502, "");
    r.ha.route("/evals.json", 500, "");
    r.ha.route("/budget.json", 200, "<html>not json</html>");
    assert_eq!(r.client.get_json("/").await, Err(CoreError::NotAllowed));
    assert_eq!(
        r.client.get_json("/gaps.json").await,
        Err(CoreError::CoreUnavailable)
    );
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::NotFound)
    );
    assert_eq!(
        r.client.get_json("/evals.json").await.unwrap_err().code(),
        "core_error"
    );
    assert_eq!(
        r.client.get_json("/budget.json").await.unwrap_err().code(),
        "core_error"
    );
}

#[tokio::test]
async fn the_supervisor_side_maps_too() {
    let r = rig("sup", 1 << 20).await;
    r.ha.route("/health.json", 200, "{}");
    r.ha.mode(Mode::Unauthorized);
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::CoreUnavailable)
    );
    r.ha.mode(Mode::Stopped);
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::CoreUnavailable)
    );
    r.ha.mode(Mode::Disconnected);
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::Unreachable)
    );
    r.ha.mode(Mode::SignedOut);
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::SignedOut)
    );
}

#[tokio::test]
async fn an_admin_only_panel_with_a_known_slug_is_not_allowed() {
    let ha = FakeHa::start().await;
    ha.mode(Mode::Unauthorized);
    let clock = Arc::new(FakeClock::default());
    let session = IngressSession::new(
        Arc::new(FakeCommands(ha.clone())),
        clock,
        Some(fake::SLUG.into()),
        "jarvis_core",
    );
    assert_eq!(session.ticket().await, Err(CoreError::NotAllowed));
}

#[tokio::test]
async fn routes_off_the_list_are_refused_without_a_request() {
    let r = rig("allow", 1 << 20).await;
    for bad in [
        "/approvals/decide",
        "/safe-mode/exit",
        "/../api/config",
        "/config",
    ] {
        assert_eq!(
            r.client.get_json(bad).await,
            Err(CoreError::RouteRefused),
            "{bad}"
        );
    }
    assert!(r.ha.hits().is_empty());
    assert_eq!(r.ha.sup.lock().unwrap().created, 0);
}

// ---- the offline cache ----

#[tokio::test]
async fn the_last_good_copy_comes_back_stale_when_the_house_is_down() {
    let r = rig("stale", 1 << 20).await;
    r.ha.route("/health.json", 200, r#"{"rung":0}"#);
    let fresh = r.client.get_json("/health.json").await.unwrap();
    r.clock.advance(Duration::from_secs(30));

    r.ha.mode(Mode::Disconnected);
    let got = r.client.get_json("/health.json").await.unwrap();
    assert_eq!(got.data, json!({"rung": 0}));
    assert!(got.stale);
    assert_eq!(got.stale_reason, Some("unreachable"));
    assert_eq!(got.fetched_at_ms, fresh.fetched_at_ms);

    r.ha.mode(Mode::Normal);
    r.ha.route("/health.json", 502, "");
    let got = r.client.get_json("/health.json").await.unwrap();
    assert_eq!(got.stale_reason, Some("core_unavailable"));

    // Nothing cached for this one: the error itself.
    r.ha.mode(Mode::Disconnected);
    assert_eq!(
        r.client.get_json("/gaps.json").await,
        Err(CoreError::Unreachable)
    );
}

#[tokio::test]
async fn a_signed_out_person_never_sees_the_cache_and_it_is_cleared() {
    let r = rig("signout", 1 << 20).await;
    r.ha.route("/approvals.json", 200, r#"[{"id":"A1"}]"#);
    r.client.get_json("/approvals.json").await.unwrap();
    assert_eq!(std::fs::read_dir(&r.dir).unwrap().count(), 1);

    r.ha.mode(Mode::SignedOut);
    assert_eq!(
        r.client.get_json("/approvals.json").await,
        Err(CoreError::SignedOut)
    );
    assert_eq!(std::fs::read_dir(&r.dir).unwrap().count(), 0);
    r.ha.mode(Mode::Disconnected);
    assert_eq!(
        r.client.get_json("/approvals.json").await,
        Err(CoreError::Unreachable)
    );
}

#[tokio::test]
async fn forgetting_clears_the_cache_and_the_session() {
    let r = rig("forget", 1 << 20).await;
    r.ha.route("/health.json", 200, "{}");
    r.client.get_json("/health.json").await.unwrap();
    r.client.forget().await;
    assert_eq!(std::fs::read_dir(&r.dir).unwrap().count(), 0);
    r.ha.mode(Mode::Disconnected);
    assert_eq!(
        r.client.get_json("/health.json").await,
        Err(CoreError::Unreachable)
    );
    r.ha.mode(Mode::Normal);
    r.client.get_json("/health.json").await.unwrap();
    assert_eq!(r.ha.sup.lock().unwrap().created, 2);
}

#[tokio::test]
async fn the_cache_keeps_under_its_cap() {
    let big = format!("\"{}\"", "x".repeat(400));
    let r = rig("cap", 1200).await;
    for route in [
        "/turn/a.json",
        "/turn/b.json",
        "/turn/c.json",
        "/turn/d.json",
    ] {
        r.ha.route(route, 200, &big);
        r.client.get_json(route).await.unwrap();
        // Distinct modification times for the eviction order.
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let total: u64 = std::fs::read_dir(&r.dir)
        .unwrap()
        .map(|e| e.unwrap().metadata().unwrap().len())
        .sum();
    assert!(total <= 1200, "{total}");
    r.ha.mode(Mode::Disconnected);
    assert!(r.client.get_json("/turn/d.json").await.unwrap().stale);
    assert_eq!(
        r.client.get_json("/turn/a.json").await,
        Err(CoreError::Unreachable)
    );
}

// ---- the invalidation stream ----

fn quick(route: &str) -> Options {
    Options {
        route: route.into(),
        backoff: Backoff::new(Duration::from_millis(10), Duration::from_millis(40), 3),
        idle: Duration::from_secs(5),
    }
}

async fn next(rx: &mut tokio::sync::mpsc::Receiver<Invalidation>) -> Invalidation {
    tokio::time::timeout(WAIT, rx.recv())
        .await
        .expect("no event")
        .expect("closed")
}

fn inv(topic: &str, id: Option<&str>) -> Invalidation {
    Invalidation {
        topic: topic.into(),
        id: id.map(str::to_owned),
    }
}

#[tokio::test]
async fn the_stream_reconnects_with_the_last_event_id() {
    let r = rig("sse", 1 << 20).await;
    {
        let mut h = r.ha.http.lock().unwrap();
        h.streams.push_back(vec![
            "retry: 20\n: ping\n\n",
            "id: 1\nevent: approvals\ndata: {\"pending\":1,\"id\":\"A1\"}\n\n",
            "id: 2\nevent: invalidate\ndata: {\"scope\":\"health\"}\n\n",
        ]);
        h.streams
            .push_back(vec!["id: 3\nevent: plugins_changed\ndata: {}\n\n"]);
    }
    let (mut rx, task) = sse::subscribe(r.client.clone(), quick("/events"));
    assert_eq!(next(&mut rx).await, inv("*", None));
    assert_eq!(next(&mut rx).await, inv("approvals", Some("A1")));
    assert_eq!(next(&mut rx).await, inv("health", None));
    assert_eq!(next(&mut rx).await, inv("*", None));
    assert_eq!(next(&mut rx).await, inv("plugins_changed", None));
    let hits: Vec<_> =
        r.ha.hits()
            .into_iter()
            .filter(|h| h.path.ends_with("/events"))
            .collect();
    assert_eq!(hits[0].last_event_id, None);
    assert_eq!(hits[1].last_event_id.as_deref(), Some("2"));
    assert_eq!(cookie_of(&hits[0]), "ingress_session=TEST-SESSION-1");
    drop(rx);
    tokio::time::timeout(WAIT, task).await.unwrap().unwrap();
}

#[tokio::test]
async fn the_stream_replaces_a_refused_session_and_survives_an_outage() {
    let r = rig("sse401", 1 << 20).await;
    r.ha.http
        .lock()
        .unwrap()
        .streams
        .push_back(vec!["event: health\ndata: {}\n\n"]);
    // A session the Supervisor has already forgotten.
    r.ha.route("/health.json", 200, "{}");
    r.client.get_json("/health.json").await.unwrap();
    r.ha.expire_sessions();
    let (mut rx, _task) = sse::subscribe(r.client.clone(), quick("/events"));
    assert_eq!(next(&mut rx).await, inv("*", None));
    assert_eq!(next(&mut rx).await, inv("health", None));
    assert!(r.ha.sup.lock().unwrap().created >= 2);
    // No more streams: 503s, retried with backoff, nothing sent and nothing hangs.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(rx.try_recv().is_err());
    let tries =
        r.ha.hits()
            .iter()
            .filter(|h| h.path.ends_with("/events"))
            .count();
    assert!(tries >= 3, "{tries}");
}
