//! Spike D-0: a throwaway CLI that signs in to Home Assistant with an OAuth loopback redirect and
//! runs Assist turns over the WebSocket API, printing every message with its time since the run
//! was sent. Not product code: it answers the questions in docs/spikes/d-0-assist-client.md.
//!
//! Everything real comes from arguments or the environment. The session file it writes holds
//! tokens: keep it outside the repository.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, bail, Context, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use clap::{Args, Parser, Subcommand};
use futures_util::{SinkExt, StreamExt};
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, PrivateKeyDer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::Connector;

const DEADLINE: Duration = Duration::from_secs(15);

#[derive(Parser)]
#[command(about = "Jarvis Desk spike D-0")]
struct Cli {
    #[command(flatten)]
    tls: TlsArgs,
    #[command(subcommand)]
    command: Command,
}

#[derive(Args)]
struct TlsArgs {
    /// PEM client certificate (chain) to present, for a tunnel that asks for one.
    #[arg(long, env = "D0_CLIENT_CERT", global = true)]
    client_cert: Option<PathBuf>,
    /// PEM private key for --client-cert.
    #[arg(long, env = "D0_CLIENT_KEY", global = true)]
    client_key: Option<PathBuf>,
}

#[derive(Subcommand)]
enum Command {
    /// Sign in through the browser with a loopback redirect, and save the tokens.
    Signin {
        /// Home Assistant's base URL, for example http://192.0.2.10:8123
        #[arg(long, env = "D0_SERVER")]
        server: String,
        /// Where to write the session (tokens). Keep it outside the repository.
        #[arg(long, env = "D0_SESSION")]
        session: PathBuf,
        /// Loopback port to listen on; 0 picks a free one.
        #[arg(long, default_value_t = 0)]
        port: u16,
        /// Host name used in client_id and redirect_uri: 127.0.0.1, localhost or [::1].
        #[arg(long, default_value = "127.0.0.1")]
        loopback_host: String,
        /// Send no PKCE challenge (to show the flow works without it).
        #[arg(long)]
        no_pkce: bool,
        /// Use this redirect_uri instead of the one on the client_id origin (negative tests).
        #[arg(long)]
        redirect_uri: Option<String>,
        /// Use this client_id instead of the loopback origin (negative tests).
        #[arg(long)]
        client_id: Option<String>,
    },
    /// Swap the refresh token for a new access token.
    Refresh {
        #[arg(long, env = "D0_SESSION")]
        session: PathBuf,
    },
    /// Revoke the refresh token (and every access token made from it).
    Revoke {
        #[arg(long, env = "D0_SESSION")]
        session: PathBuf,
    },
    /// Run one Assist turn and print every event.
    Turn(TurnArgs),
}

#[derive(Args)]
struct TurnArgs {
    #[arg(long, env = "D0_SESSION")]
    session: PathBuf,
    /// Typed turn: start at the intent stage with this text.
    #[arg(long, conflicts_with = "wav")]
    text: Option<String>,
    /// Spoken turn: a 16 kHz mono 16-bit WAV file, sent at real-time pace.
    #[arg(long)]
    wav: Option<PathBuf>,
    /// Pipeline id; omitted means the preferred pipeline.
    #[arg(long)]
    pipeline: Option<String>,
    #[arg(long)]
    conversation_id: Option<String>,
    /// intent or tts.
    #[arg(long, default_value = "tts")]
    end_stage: String,
    /// Run timeout in seconds sent to Home Assistant.
    #[arg(long)]
    timeout: Option<f64>,
    /// Fetch the TTS audio (at tts_start_streaming or tts-end) and write it here.
    #[arg(long)]
    audio_out: Option<PathBuf>,
    /// Fetch the TTS audio without the Authorization header.
    #[arg(long)]
    audio_without_token: bool,
    /// After the end of audio is sent, keep sending silence for this many ms (VAD tests).
    #[arg(long, default_value_t = 0)]
    trailing_silence_ms: u64,
    /// Do not send the end-of-audio frame; rely on Home Assistant's VAD.
    #[arg(long)]
    no_end_frame: bool,
    /// Print each event's full JSON.
    #[arg(long)]
    raw: bool,
}

#[derive(Serialize, Deserialize)]
struct Session {
    server: String,
    client_id: String,
    access_token: String,
    refresh_token: String,
    expires_in: u64,
    obtained_at: u64,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let tls = Arc::new(tls_config(&cli.tls)?);
    let http = reqwest::Client::builder()
        .tls_backend_preconfigured((*tls).clone())
        .timeout(DEADLINE)
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    match cli.command {
        Command::Signin {
            server,
            session,
            port,
            loopback_host,
            no_pkce,
            redirect_uri,
            client_id,
        } => {
            let s = signin(
                &http,
                &server,
                port,
                &loopback_host,
                !no_pkce,
                client_id,
                redirect_uri,
            )
            .await?;
            save(&session, &s)?;
            println!(
                "signed in: client_id={} expires_in={}s refresh_token_len={}",
                s.client_id,
                s.expires_in,
                s.refresh_token.len()
            );
        }
        Command::Refresh { session } => {
            let mut s = load(&session)?;
            refresh(&http, &mut s).await?;
            save(&session, &s)?;
            println!("refreshed: expires_in={}s", s.expires_in);
        }
        Command::Revoke { session } => {
            let s = load(&session)?;
            let resp = http
                .post(format!("{}/auth/revoke", s.server))
                .form(&[("token", s.refresh_token.as_str())])
                .send()
                .await?;
            println!("revoke answered {}", resp.status());
        }
        Command::Turn(args) => turn(&http, tls, args).await?,
    }
    Ok(())
}

// ring keeps the spike free of a C toolchain; it lacks post-quantum key exchange, so the
// real client should weigh aws-lc-rs (card D-2).
#[allow(deprecated)]
fn tls_config(args: &TlsArgs) -> Result<rustls::ClientConfig> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots);
    let mut config = match (&args.client_cert, &args.client_key) {
        (Some(cert), Some(key)) => {
            let chain = CertificateDer::pem_file_iter(cert)
                .context("reading the client certificate")?
                .collect::<Result<Vec<_>, _>>()?;
            let key = PrivateKeyDer::from_pem_file(key).context("reading the client key")?;
            builder.with_client_auth_cert(chain, key)?
        }
        (None, None) => builder.with_no_client_auth(),
        _ => bail!("give both --client-cert and --client-key, or neither"),
    };
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

fn random_b64(bytes: usize) -> Result<String> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| anyhow!("no randomness: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn save(path: &Path, s: &Session) -> Result<()> {
    std::fs::write(path, serde_json::to_vec_pretty(s)?)?;
    Ok(())
}

fn load(path: &Path) -> Result<Session> {
    Ok(serde_json::from_slice(&std::fs::read(path)?)?)
}

async fn signin(
    http: &reqwest::Client,
    server: &str,
    port: u16,
    loopback_host: &str,
    pkce: bool,
    client_id_override: Option<String>,
    redirect_override: Option<String>,
) -> Result<Session> {
    let server = server.trim_end_matches('/').to_string();
    let bind = if loopback_host == "[::1]" {
        "[::1]"
    } else {
        "127.0.0.1"
    };
    let listener = TcpListener::bind(format!("{bind}:{port}")).await?;
    let port = listener.local_addr()?.port();
    let origin = format!("http://{loopback_host}:{port}");
    let client_id = client_id_override.unwrap_or_else(|| format!("{origin}/"));
    let redirect_uri = redirect_override.unwrap_or_else(|| format!("{origin}/callback"));
    let state = random_b64(16)?;
    let verifier = random_b64(32)?;
    let mut authorize = url::Url::parse(&format!("{server}/auth/authorize"))?;
    authorize
        .query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("state", &state);
    if pkce {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        authorize
            .query_pairs_mut()
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
    }
    // The URL is the one thing a person (or the browser driver in the spike) needs.
    println!("AUTHORIZE_URL {authorize}");

    let code = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            let (mut sock, _) = listener.accept().await?;
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await?;
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let target = head.split_whitespace().nth(1).unwrap_or("/").to_string();
            let url = url::Url::parse(&format!("{origin}{target}"))?;
            let get = |k: &str| {
                url.query_pairs()
                    .find(|(key, _)| key == k)
                    .map(|(_, v)| v.into_owned())
            };
            let (status, body, result) = match (get("code"), get("state")) {
                (Some(code), Some(s)) if s == state => {
                    ("200 OK", "Signed in. You can close this tab.", Some(code))
                }
                (Some(_), _) => ("400 Bad Request", "State did not match.", None),
                _ => ("404 Not Found", "Not here.", None),
            };
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            sock.write_all(reply.as_bytes()).await?;
            println!("callback: {} {}", status, url.path());
            if let Some(code) = result {
                return Ok::<String, anyhow::Error>(code);
            }
        }
    })
    .await
    .context("no redirect within five minutes")??;

    let mut form = vec![
        ("grant_type", "authorization_code".to_string()),
        ("code", code),
        ("client_id", client_id.clone()),
    ];
    if pkce {
        form.push(("code_verifier", verifier));
    }
    let resp = http
        .post(format!("{server}/auth/token"))
        .form(&form)
        .send()
        .await?;
    let status = resp.status();
    let body: Value = resp.json().await?;
    if !status.is_success() {
        bail!("token exchange answered {status}: {body}");
    }
    Ok(Session {
        server,
        client_id,
        access_token: str_field(&body, "access_token")?,
        refresh_token: str_field(&body, "refresh_token")?,
        expires_in: body["expires_in"].as_u64().unwrap_or(0),
        obtained_at: now(),
    })
}

fn str_field(v: &Value, k: &str) -> Result<String> {
    v[k].as_str()
        .map(str::to_string)
        .ok_or_else(|| anyhow!("no {k} in {v}"))
}

async fn refresh(http: &reqwest::Client, s: &mut Session) -> Result<()> {
    let resp = http
        .post(format!("{}/auth/token", s.server))
        .form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", s.refresh_token.as_str()),
            ("client_id", s.client_id.as_str()),
        ])
        .send()
        .await?;
    let status = resp.status();
    let body: Value = resp.json().await?;
    if !status.is_success() {
        bail!("refresh answered {status}: {body}");
    }
    s.access_token = str_field(&body, "access_token")?;
    s.expires_in = body["expires_in"].as_u64().unwrap_or(0);
    s.obtained_at = now();
    Ok(())
}

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn recv_json(ws: &mut Ws) -> Result<Value> {
    loop {
        let msg = tokio::time::timeout(Duration::from_secs(330), ws.next())
            .await
            .context("no message from Home Assistant")?
            .ok_or_else(|| anyhow!("socket closed"))??;
        match msg {
            Message::Text(t) => return Ok(serde_json::from_str(t.as_str())?),
            Message::Close(c) => bail!("socket closed: {c:?}"),
            _ => continue,
        }
    }
}

async fn turn(http: &reqwest::Client, tls: Arc<rustls::ClientConfig>, a: TurnArgs) -> Result<()> {
    let mut s = load(&a.session)?;
    if now() + 60 > s.obtained_at + s.expires_in {
        refresh(http, &mut s).await?;
        save(&a.session, &s)?;
        println!("(refreshed the access token first)");
    }
    let ws_url = format!(
        "{}/api/websocket",
        s.server
            .replacen("https://", "wss://", 1)
            .replacen("http://", "ws://", 1)
    );
    let t_connect = Instant::now();
    let (mut ws, _) = tokio::time::timeout(
        DEADLINE,
        tokio_tungstenite::connect_async_tls_with_config(
            ws_url.as_str(),
            None,
            true,
            Some(Connector::Rustls(tls)),
        ),
    )
    .await
    .context("connect deadline")??;
    let hello = recv_json(&mut ws).await?;
    ws.send(Message::Text(
        json!({"type": "auth", "access_token": s.access_token})
            .to_string()
            .into(),
    ))
    .await?;
    let auth = recv_json(&mut ws).await?;
    println!(
        "connected in {} ms: {} -> {}",
        t_connect.elapsed().as_millis(),
        hello["type"],
        auth
    );
    if auth["type"] != "auth_ok" {
        bail!("not signed in");
    }

    let mut run = json!({"id": 1, "type": "assist_pipeline/run", "end_stage": a.end_stage});
    if let Some(text) = &a.text {
        run["start_stage"] = json!("intent");
        run["input"] = json!({ "text": text });
    } else if a.wav.is_some() {
        run["start_stage"] = json!("stt");
        run["input"] = json!({ "sample_rate": 16000 });
    } else {
        bail!("give --text or --wav");
    }
    if let Some(p) = &a.pipeline {
        run["pipeline"] = json!(p);
    }
    if let Some(c) = &a.conversation_id {
        run["conversation_id"] = json!(c);
    }
    if let Some(t) = a.timeout {
        run["timeout"] = json!(t);
    }
    println!("SEND {run}");
    let t0 = Instant::now();
    ws.send(Message::Text(run.to_string().into())).await?;

    let mut audio_task: Option<tokio::task::JoinHandle<Result<String>>> = None;
    let mut sender: Option<tokio::task::JoinHandle<Result<Vec<u8>>>> = None;
    let (frames_tx, mut frames_rx) = tokio::sync::mpsc::channel::<Message>(64);
    loop {
        let msg = tokio::select! {
            m = recv_json(&mut ws) => m?,
            Some(frame) = frames_rx.recv() => { ws.send(frame).await?; continue; }
        };
        let ms = t0.elapsed().as_millis();
        if msg["type"] == "result" {
            println!(
                "{ms:>6} ms  result success={} {}",
                msg["success"],
                msg.get("error").unwrap_or(&Value::Null)
            );
            if msg["success"] != true {
                break;
            }
            continue;
        }
        let event = &msg["event"];
        let kind = event["type"].as_str().unwrap_or("?");
        if a.raw {
            println!("{ms:>6} ms  {kind:<16} {}", msg);
        } else {
            println!("{ms:>6} ms  {kind:<16} {}", summarise(kind, &event["data"]));
        }
        let data = &event["data"];
        match kind {
            "run-start" => {
                if let Some(wav) = &a.wav {
                    let id = data["runner_data"]["stt_binary_handler_id"]
                        .as_u64()
                        .ok_or_else(|| anyhow!("no stt_binary_handler_id"))?
                        as u8;
                    let pcm = read_wav(wav)?;
                    sender = Some(tokio::spawn(send_audio(
                        frames_tx.clone(),
                        id,
                        pcm,
                        a.trailing_silence_ms,
                        !a.no_end_frame,
                    )));
                }
                // The URL is known from run-start; it is fetched once streaming starts or
                // tts-end arrives.
                if let Some(url) = data["tts_output"]["url"].as_str() {
                    let _ = LAST_TTS_URL.set(url.to_string());
                }
            }
            "intent-progress" if data["tts_start_streaming"] == true => {
                if let Some(out) = &a.audio_out {
                    audio_task = Some(spawn_fetch(
                        http,
                        &s,
                        &msg,
                        out,
                        a.audio_without_token,
                        t0,
                        true,
                    )?);
                }
            }
            "tts-end" => {
                if audio_task.is_none() {
                    if let Some(out) = &a.audio_out {
                        audio_task = Some(spawn_fetch(
                            http,
                            &s,
                            &msg,
                            out,
                            a.audio_without_token,
                            t0,
                            false,
                        )?);
                    }
                }
            }
            "run-end" => break,
            _ => {}
        }
    }
    // Anything after run-end? (A run timeout sends its error event after run-end.)
    while let Ok(Ok(msg)) =
        tokio::time::timeout(Duration::from_millis(500), recv_json(&mut ws)).await
    {
        let ms = t0.elapsed().as_millis();
        println!("{ms:>6} ms  after run-end: {msg}");
    }
    if let Some(h) = sender {
        h.abort();
    }
    if let Some(task) = audio_task {
        println!("{}", task.await??);
    }
    println!("turn took {} ms", t0.elapsed().as_millis());
    Ok(())
}

fn summarise(kind: &str, d: &Value) -> String {
    match kind {
        "run-start" => format!(
            "pipeline={} conversation_id={} handler={} tts_url={} stream_response={}",
            d["pipeline"],
            d["conversation_id"],
            d["runner_data"]["stt_binary_handler_id"],
            d["tts_output"]["url"],
            d["tts_output"]["stream_response"]
        ),
        "stt-end" => format!("text={}", d["stt_output"]["text"]),
        "intent-progress" => d.to_string(),
        "intent-end" => format!(
            "speech={} conversation_id={} continue={}",
            d["intent_output"]["response"]["speech"]["plain"]["speech"],
            d["intent_output"]["conversation_id"],
            d["intent_output"]["continue_conversation"]
        ),
        "tts-end" => format!(
            "url={} mime={}",
            d["tts_output"]["url"], d["tts_output"]["mime_type"]
        ),
        _ => d.to_string(),
    }
}

/// Finds the audio URL (tts-end's tts_output, or for streaming the one run-start announced, which
/// the caller passes as the message) and fetches it in the background.
fn spawn_fetch(
    http: &reqwest::Client,
    s: &Session,
    msg: &Value,
    out: &Path,
    without_token: bool,
    t0: Instant,
    streaming: bool,
) -> Result<tokio::task::JoinHandle<Result<String>>> {
    let url = msg["event"]["data"]["tts_output"]["url"]
        .as_str()
        .map(str::to_string);
    let url = match (url, streaming) {
        (Some(u), _) => u,
        (None, true) => LAST_TTS_URL
            .get()
            .cloned()
            .ok_or_else(|| anyhow!("streaming started but run-start gave no URL"))?,
        (None, false) => bail!("tts-end without a URL"),
    };
    let full = if url.starts_with("http") {
        url
    } else {
        format!("{}{}", s.server, url)
    };
    let mut req = http.get(&full).timeout(Duration::from_secs(120));
    if !without_token {
        req = req.bearer_auth(&s.access_token);
    }
    let out = out.to_path_buf();
    Ok(tokio::spawn(async move {
        let started = t0.elapsed().as_millis();
        let resp = req.send().await?;
        let status = resp.status();
        let ctype = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let mut first: Option<u128> = None;
        let mut bytes = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            if first.is_none() && !chunk.is_empty() {
                first = Some(t0.elapsed().as_millis());
            }
            bytes.extend_from_slice(&chunk);
        }
        std::fs::write(&out, &bytes)?;
        Ok(format!(
            "audio: GET started at {started} ms, status {status}, type {ctype}, first byte at {} ms, {} bytes, done at {} ms",
            first.map(|f| f.to_string()).unwrap_or_else(|| "-".into()),
            bytes.len(),
            t0.elapsed().as_millis()
        ))
    }))
}

static LAST_TTS_URL: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn read_wav(path: &Path) -> Result<Vec<u8>> {
    let mut r = hound::WavReader::open(path)?;
    let spec = r.spec();
    if spec.sample_rate != 16000 || spec.channels != 1 || spec.bits_per_sample != 16 {
        bail!("need 16 kHz mono 16-bit, got {spec:?}");
    }
    let mut pcm = Vec::new();
    for s in r.samples::<i16>() {
        pcm.extend_from_slice(&s?.to_le_bytes());
    }
    Ok(pcm)
}

/// Sends 20 ms frames at real-time pace, each prefixed with the handler id, then the end frame
/// (the handler id alone).
async fn send_audio(
    tx: tokio::sync::mpsc::Sender<Message>,
    id: u8,
    pcm: Vec<u8>,
    trailing_silence_ms: u64,
    end_frame: bool,
) -> Result<Vec<u8>> {
    const FRAME: usize = 640; // 20 ms of 16 kHz 16-bit mono
    let silence = vec![0u8; FRAME];
    let trailing = (trailing_silence_ms / 20) as usize;
    let mut tick = tokio::time::interval(Duration::from_millis(20));
    let frames = pcm
        .chunks(FRAME)
        .chain(std::iter::repeat_n(&silence[..], trailing));
    for chunk in frames {
        tick.tick().await;
        let mut f = Vec::with_capacity(chunk.len() + 1);
        f.push(id);
        f.extend_from_slice(chunk);
        if tx.send(Message::Binary(f.into())).await.is_err() {
            return Ok(Vec::new());
        }
    }
    if end_frame {
        let _ = tx.send(Message::Binary(vec![id].into())).await;
        println!("        (end-of-audio frame sent)");
    }
    Ok(Vec::new())
}
