# Spike D-0: Jarvis Desk as an Assist client

Card D-0 in `docs/design/clients.md` section 8 (jarvis-core). Run on 8 December 2026 against a
throwaway Home Assistant **2026.12.0** (`ghcr.io/home-assistant/home-assistant:2026.12.0`, the
house's pinned version) in Docker, with offline fakes for speech-to-text, text-to-speech and the
conversation agent. The source references are to that image
(`/usr/src/homeassistant/homeassistant/...`); line numbers are from 2026.12.0.

Everything that could be answered without the owner's PC was answered here. Section 6 lists what
was not run and how the owner runs it.

## 1. The answer in one page

| Question | Answer |
|---|---|
| OAuth with a loopback redirect | **Works, proven end to end** through Home Assistant's own `/auth/authorize` page in a real (headless) Chrome: `client_id = http://127.0.0.1:<port>/`, `redirect_uri = http://127.0.0.1:<port>/callback`, PKCE S256, code exchanged at `/auth/token`, refresh works, revoke works. Also works with `localhost` and without PKCE. Home Assistant does not fetch anything when the redirect is on the client id's origin. |
| Access token lifetime | 1800 s (30 min). The refresh token lasts 90 days from its **last use** (sliding), so a client that refreshes at least once in 90 days stays signed in. |
| Revoking | `POST /auth/revoke` with `token=<refresh token>` (always 200). The person can also delete it on their profile page (Security, Refresh tokens), where it is listed by its client id. Revoking closes any open WebSocket made with it at once, and access tokens made from it stop working at once. |
| `assist_pipeline/run` shapes | Section 3, with every event as observed. Binary audio frames are `[handler id byte] + PCM`; a frame of just the handler id byte ends the audio. |
| Does the `tts-end` URL need the token? | **No.** `/api/tts_proxy/<token>.<ext>` has `requires_auth = False`; the random token in the path is the capability. Tested: 200 without a header, 404 for a made-up token. It can be fetched more than once; it lives 5 min after its last fetch. |
| Streaming speech (`tts_start_streaming`) | Proven with a streaming agent and a streaming TTS engine: `run-start` already carries the audio URL and `stream_response: true`; an `intent-progress` event with `{"tts_start_streaming": true}` arrives once the reply passes 60 characters; fetching the URL then returned the first audio byte **about 1.1 s before `intent-end`** in the test. The Jarvis agent sets `supports_streaming = True`; whether the house's TTS engine accepts streamed input is for the owner to check (section 6). |
| Audio format | Home Assistant converts the reply to **MP3** (16 kHz mono here) by default; `mime_type` says so. A client cannot choose WAV through `assist_pipeline/run`. |

**Recommendation for card D-2: sign in with OAuth, loopback redirect, PKCE.** Long-lived tokens
stay as a fallback only (pasted on a settings page, kept in Credential Manager). Details in 2.6.

## 2. Question 1: OAuth for a native app with a loopback redirect

### 2.1 The rules in the source

`homeassistant/components/auth/indieauth.py`:

- `_parse_client_id` (lines 392-473): the client id must be `http` or `https`, have no fragment,
  no user or password, no `.`/`..` segments; a missing path counts as `/`. Host names are always
  allowed. An IP address is allowed if it is local (`is_local`, which includes `127.0.0.1` and
  `::1`), or if it equals the address the request was made to. So `http://127.0.0.1:53124/` and
  `http://localhost:53124/` are both valid client ids. The port is part of the client id.
- `verify_redirect_uri` (lines 27-94), in order:
  1. Valid if the redirect has the **same scheme and netloc (host and port)** as the client id
     (lines 49-56). No fetch happens. This is the path Jarvis Desk uses.
  2. Hard-coded allowances for the official iOS and Android apps (lines 58-71).
  3. Otherwise Home Assistant **fetches the client id URL** (`fetch_redirect_uris`, lines
     187-249): first 10 kB, 5 s timeout, from the Home Assistant box itself. It accepts
     `<link rel="redirect_uri" href=...>` tags, or (new) an OAuth Client ID Metadata Document
     (JSON with `client_id` and `redirect_uris`) when the client id is an `https` URL with a path
     and answers 200 directly (lines 261-327). A fetch error means "no redirect URIs", so the
     login is refused, not crashed.
  4. With PKCE S256 only, a loopback redirect (`http`, host `127.0.0.1`, `::1` or `localhost`)
     may differ **in port only** from one the client id advertises (lines 78-87,
     `_without_loopback_port` lines 97-124; RFC 8252 section 7.3). This is the route for an
     `https` client id page that lists `http://127.0.0.1/callback`; Jarvis Desk does not need it.
- `login_flow.py` lines 386-436: `POST /auth/login_flow` checks the client id, accepts optional
  `code_challenge` (43 base64url characters) and `code_challenge_method` (only `S256`); the
  redirect is checked when the flow finishes (lines 311-320), and a refused redirect answers
  403 "Invalid redirect URI". Lines 487-497: the flow is pinned to the IP address that started it.
- `auth/__init__.py` lines 326-429: the code exchange needs the same `client_id`; if the flow had
  a challenge, `code_verifier` is required and checked (lines 356-380); a verifier without a
  challenge is refused. Codes live 10 minutes. Lines 431-497: a refresh must send the **same
  `client_id`** the token was issued to, or it gets `400 invalid_request`.
- `auth/const.py`: `ACCESS_TOKEN_EXPIRATION = 30 min`, `REFRESH_TOKEN_EXPIRATION = 90 days`;
  `auth/auth_store.py` lines 283-293 move the expiry 90 days on from every use.
- The frontend's authorize page (`hass_frontend/frontend_latest/authorize.*.js`) reads
  `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method` and
  `response_type` from the query string and passes them to `/auth/login_flow`; on success it
  sends the browser to `redirect_uri?code=...&state=...`. `/.well-known/oauth-authorization-server`
  advertises `code_challenge_methods_supported: ["S256"]` and `/auth/revoke`.

### 2.2 What was run

`spikes/d0` (Rust, `d0-spike signin`) listens on `127.0.0.1:<free port>`, prints the authorize
URL, waits for the callback, checks `state`, and exchanges the code with the verifier.
`spikes/d0/browser_login.mjs` played the person: it opened the URL in headless Chrome, typed a
non-admin test user's name and password into Home Assistant's own login page and pressed Enter.
Home Assistant listened on a LAN-style address (`192.0.2.2:8123` in the log below, a
documentation address standing in for the container host), so the loopback is a different origin,
as on the owner's PC.

```
URL: http://192.0.2.2:8123/auth/authorize?response_type=code&client_id=http%3A%2F%2F127.0.0.1%3A45757%2F
     &redirect_uri=http%3A%2F%2F127.0.0.1%3A45757%2Fcallback&state=<s>&code_challenge=<c>&code_challenge_method=S256
navigated: http://192.0.2.2:8123/auth/authorize
navigated: http://127.0.0.1:45757/callback
landed on: http://127.0.0.1:45757/callback?code=<redacted>&state=... body: Signed in. You can close this tab.
signed in: client_id=http://127.0.0.1:45757/ expires_in=1800s refresh_token_len=128
```

The login page says "You're about to give http://127.0.0.1:45757/ access to your Home Assistant
instance." That is the only place the person sees the client id.

| Variant | Result |
|---|---|
| `127.0.0.1`, PKCE | Signed in |
| `127.0.0.1`, no PKCE | Signed in |
| `localhost`, PKCE | Signed in |
| `[::1]` | Not run: the spike container has no IPv6. The source treats it like `127.0.0.1` |
| Redirect on another loopback port (`127.0.0.1:1`), PKCE | Refused: page shows "Error: Invalid redirect URI". Home Assistant fetched the client id URL first (log: `redirect_uri http://127.0.0.1:1/callback is not among the advertised redirect uris []`) |
| Loopback client id, redirect to Home Assistant's own origin | Refused the same way |
| `refresh` with the right client id | 200, `expires_in: 1800` |
| `refresh` with a different client id, or none | `400 {"error":"invalid_request"}` |
| REST call with the access token | 200 |
| `POST /auth/revoke token=<refresh>` | 200 |
| Same access token after revoke | 401 |
| `refresh` after revoke | `400 {"error":"invalid_grant"}` |
| Revoke while a pipeline run is open on a WebSocket | Socket closed at once (close code 1000), no `run-end` |

Two side effects worth knowing:

- A refused redirect is logged as a failed login (`http.ban`: "Login attempt or request with
  invalid authentication"). If the house has `ip_ban_enabled` with a threshold, a client that
  keeps getting its redirect wrong can get the PC's address banned. A correct client never
  triggers it.
- When the redirect does not match, Home Assistant fetches the client id URL from the box. For a
  loopback client id that means the box fetches its own `127.0.0.1:<port>`; harmless, but it is
  why the redirect must sit on the client id's own origin.

### 2.3 Token lifetimes and the WebSocket

- Access token: 30 min, from `expires_in`. The WebSocket checks the token **only at `auth`**
  (`websocket_api/auth.py`): an open connection outlives its access token. It is closed when the
  refresh token is revoked (`async_register_revoke_token_callback`, `auth.py` lines 119-123).
- So the client refreshes before each new connection (or a minute before expiry), and does not
  need to reconnect every 30 minutes.
- Refresh token: 90 days from last use. An app used once a quarter stays signed in.

### 2.4 Revoking, for the person

- From the app: "Sign out" calls `POST /auth/revoke` with the refresh token, then deletes it from
  Credential Manager.
- From Home Assistant: profile page, Security tab, "Refresh tokens": the entry shows the client id
  (`http://127.0.0.1:<port>/`), created and last-used time and IP. Deleting it signs the app out and
  closes its socket. The WebSocket commands are `auth/refresh_tokens` and
  `auth/delete_refresh_token`.

### 2.5 Alternatives (not needed, recorded for completeness)

- **Client id = Home Assistant's own URL** (what the bake script in jarvis-core does): works only
  if the redirect is also on Home Assistant's origin, so a native app cannot receive the code.
  Not usable for a loopback listener.
- **A public `https` page** as client id, carrying `<link rel="redirect_uri"
  href="http://127.0.0.1/callback">` or a Client ID Metadata Document listing it: with PKCE, the
  loopback port may then vary (2.1 step 4). It needs the box to reach the internet at sign-in and
  puts a page in this public repository's Pages. The loopback origin gives the same result with
  no fetch.

### 2.6 Recommendation for D-2: sign-in method

Use **OAuth with a loopback redirect and PKCE**:

1. Bind `127.0.0.1:0` (an IP literal, as RFC 8252 advises; not `localhost`, which can resolve to
   `::1` first on Windows and then miss a listener bound to IPv4).
2. `client_id = http://127.0.0.1:<port>/`, `redirect_uri = http://127.0.0.1:<port>/callback`,
   random `state`, PKCE S256 (43 to 128 character verifier).
3. Open the default browser at `<server>/auth/authorize?response_type=code&client_id=...&
   redirect_uri=...&state=...&code_challenge=...&code_challenge_method=S256`.
4. Accept exactly one `GET /callback` with the right `state`; answer a small "Signed in, you can
   close this tab" page; close the listener. Give up after five minutes.
5. `POST /auth/token` (form-encoded) `grant_type=authorization_code`, `code`, `client_id`,
   `code_verifier`.
6. Store **the refresh token and the client id together** in Credential Manager (the port is part
   of the client id, and a refresh must repeat it exactly). Keep the access token in memory.
7. Refresh with `grant_type=refresh_token`, `refresh_token`, `client_id`. A `400 invalid_grant`
   means "signed out" (revoked or expired), never "offline".

Why not a long-lived token as the main path: the person must make it by hand on the profile page
and paste it, it cannot be refreshed, it lasts as long as it was made for, and it is listed only as
"long-lived". The OAuth path is one browser round trip, uses the person's own password (and
two-factor if they have it), shows up as a named refresh token they can delete, and needs nothing
outside the box. Keep the long-lived token as an "advanced" fallback for a PC with no usable
browser.

Away from home the browser also has to reach `/auth/authorize` through the tunnel, so the
browser must present the client certificate too (Edge and Chrome use the Windows user store, so
importing the `.p12` once covers both the browser and the app). Section 6 has the owner check.

## 3. Question 2: `assist_pipeline/run` in 2026.12.0

### 3.1 The command

Schema: `assist_pipeline/websocket_api.py` lines 58-115. Handler: lines 116-267.

```json
{
  "id": 1,
  "type": "assist_pipeline/run",
  "start_stage": "stt",            // "wake_word" | "stt" | "intent" | "tts"
  "end_stage": "tts",              // must not be before start_stage
  "input": { "sample_rate": 16000 },
  "pipeline": "<pipeline id>",     // optional; omitted = the preferred pipeline
  "conversation_id": "<id>",       // optional, string or null
  "device_id": null,               // optional; Jarvis Desk never sends it
  "timeout": 300                   // optional, seconds, int or float; default 300
}
```

`input` per start stage:

| `start_stage` | `input` |
|---|---|
| `stt` | `sample_rate` (int, required; other rates are resampled to 16 kHz with `audioop.ratecv`), `wake_word_phrase` (optional). Extra keys allowed |
| `intent` | `text` (required) |
| `tts` | `text` (required) |
| `wake_word` | `sample_rate`, optional `timeout`, `audio_seconds_to_buffer`, `noise_suppression_level` (0-4), `auto_gain_dbfs` (0-31), `volume_multiplier`, `no_vad` |

Note: `noise_suppression_level`, `auto_gain_dbfs`, `volume_multiplier` and `no_vad` are read from
`input` for both audio start stages (lines 203-208) but the `stt` schema does not list them; extra
keys are allowed, so they pass. Jarvis Desk sends none of them and keeps Home Assistant's VAD on.

Replies, in order:

1. Errors before the run starts come as a normal error result, and no events follow:
   `{"id":1,"type":"result","success":false,"error":{"code":"pipeline-not-found","message":"Pipeline not found: id=nope"}}`
   (also any `PipelineError` from validation, for example an engine that does not support the
   language).
2. Otherwise `{"id":1,"type":"result","success":true,"result":null}`, then events:
   `{"id":1,"type":"event","event":{"type":"<event>","data":{...},"timestamp":"<ISO 8601 UTC>"}}`.

To cancel a run, send `{"id":2,"type":"unsubscribe_events","subscription":1}` (the run task is
registered as the subscription, line 251).

### 3.2 Audio frames

- `run-start.data.runner_data.stt_binary_handler_id` is an integer 1-255 (the connection's binary
  handler index plus one, `websocket_api/connection.py` lines 173-201). It was `1` on a fresh
  connection. It is `null` for a typed turn.
- Each audio frame is one WebSocket **binary** message: `[handler id as one byte] + PCM bytes`
  (`websocket_api/http.py` lines 519-526 split off the first byte).
- PCM: 16-bit little-endian, mono, at the `sample_rate` given. The spike sent 20 ms frames
  (640 bytes of audio) at real-time pace.
- End of audio: a binary message of **just the handler id byte** (an empty chunk ends the
  `stt_stream` loop, `websocket_api.py` line 166).
- Frames sent after the run has ended go to an unregistered handler; Home Assistant logs
  "Received binary message for non-existing handler" and drops them. Stop sending at `stt-vad-end`,
  `stt-end`, `error` or `run-end`.

### 3.3 Events, in order, as observed

Event types: `models.py` lines 11-28. Emitted by `run.py` (`run-start` lines 182-211, `run-end`
213-234, `error` 247-280) and `default_pipeline.py` (`stt-start` 457, `stt-vad-start`/`-end`
625-636, `stt-end` 545, `intent-start` 757, `intent-progress` 786 and 845, `intent-end` 1022,
`tts-start` 1151, `tts-end` 1175).

A spoken turn on the streaming test pipeline (stt to tts, no end frame, Home Assistant's VAD ends
the speech). Times are from sending the command; `timestamp` fields trimmed; repeated
`chat_log_delta` content events elided:

```
    1 ms result      {"id":1,"type":"result","success":true,"result":null}
    1 ms run-start   {"pipeline":"01m9aqyghd80f9y5vs4dfg3h9p","language":"en",
                      "conversation_id":"01M9ARAZCVGDY41V19E552FJWF",
                      "runner_data":{"stt_binary_handler_id":1,"timeout":300},
                      "tts_output":{"token":"hrMBHT8tPo4V427USF55bA.mp3",
                                    "url":"/api/tts_proxy/hrMBHT8tPo4V427USF55bA.mp3",
                                    "mime_type":"audio/mpeg","stream_response":true}}
    7 ms stt-start   {"engine":"stt.d0_fake_stt",
                      "metadata":{"language":"en","format":"wav","codec":"pcm","bit_rate":16,
                                  "sample_rate":16000,"channel":1},
                      "audio_processing":{"requires_external_vad":true,
                                          "prefers_auto_gain_enabled":true,
                                          "prefers_noise_reduction_enabled":true}}
 1050 ms stt-vad-start {"timestamp":1050}          // ms of audio, not wall time
 2369 ms stt-vad-end   {"timestamp":2370}
 2370 ms stt-end     {"stt_output":{"text":"spike transcript of 2370 ms, please give a long answer"}}
 2370 ms intent-start {"engine":"conversation.d0_fake_agent","language":"en",
                       "intent_input":"spike transcript of 2370 ms, please give a long answer",
                       "conversation_id":"01M9ARAZCVGDY41V19E552FJWF","device_id":null,
                       "satellite_id":null,"prefer_local_intents":false}
 2370 ms intent-progress {"chat_log_delta":{"role":"assistant"}}
 2421 ms intent-progress {"chat_log_delta":{"content":"This "}}
   ...   (one per streamed delta)
 2941 ms intent-progress {"tts_start_streaming":true}
   ...
 4063 ms intent-end  {"processed_locally":false,
                      "intent_output":{"response":{"speech":{"plain":{"speech":"This is a ... sure. ","extra_data":null}},
                                                   "card":{},"language":"en","response_type":"action_done",
                                                   "data":{"failed":[],"success":[]}},
                                       "conversation_id":"01M9ARAZCVGDY41V19E552FJWF",
                                       "continue_conversation":false}}
 4063 ms tts-start   {"engine":"tts.d0_streaming_tts","language":"en","voice":null,
                      "tts_input":"This is a ... sure. ","acknowledge_override":false}
 4063 ms tts-end     {"tts_output":{"media_id":"media-source://tts/-stream-/hrMBHT8tPo4V427USF55bA.mp3",
                                    "token":"hrMBHT8tPo4V427USF55bA.mp3",
                                    "url":"/api/tts_proxy/hrMBHT8tPo4V427USF55bA.mp3",
                                    "mime_type":"audio/mpeg"}}
 4063 ms run-end     null
```

(`intent_output.response.data` depends on the agent's response type; this is what the fake agent's
`action_done` gave.)

A typed turn (`start_stage: "intent"`, `input.text`) is the same from `intent-start` on, with
`run-start.runner_data.stt_binary_handler_id: null` and no `stt-*` events. Observed on the plain
pipeline: `result`, `run-start` (with `tts_output`, `stream_response: false`), `intent-start`,
`intent-progress` (role), `intent-progress` (content), `intent-end`, `tts-start`, `tts-end`,
`run-end`, all within 61 ms. With `end_stage: "intent"`, `run-start` has no `tts_output` and the
run ends after `intent-end`.

Rules for the client, from the source and the runs:

- `run-start.tts_output` is present only when the run ends at `tts`; its `url` equals the later
  `tts-end` URL.
- `stt-vad-start` and `stt-vad-end` carry `timestamp` in **milliseconds of audio received**, not
  wall time. `stt-vad-end` may be missing (for example when the client's end frame closes the
  stream first: observed with the end frame and silence, no VAD events at all).
- `intent-progress` carries either `chat_log_delta` (`role`, `content`, `thinking_content`,
  `tool_calls`, or a tool result) or `tts_start_streaming: true`. Only an agent that streams into
  the chat log sends deltas. Show text from `intent-end`, not from deltas, unless live text is
  wanted (deltas include tool traffic).
- `error` data is `{"code": "...", "message": "..."}`. For a stage failure (`PipelineError`) it
  comes **before** `run-end` (`run.py` lines 262-280). For the run timeout it comes **after**
  `run-end` (observed: `run-end` at 3004 ms, then `{"code":"timeout","message":"Timeout running
  pipeline"}`; `websocket_api.py` lines 253-263). So the client treats `run-end` as "the turn is
  over" and still accepts one `error` for that id shortly after.
- Error codes in the source: `pipeline-not-found` (as a result), and as `error` events
  `wake-engine-missing`, `wake-provider-missing`, `wake-stream-failed`, `wake-word-timeout`,
  `stt-provider-missing`, `stt-provider-unsupported-metadata`, `stt-stream-failed`,
  `stt-no-text-recognized`, `cloud-auth-failed`, `intent-agent-not-found`, `intent-not-supported`,
  `intent-busy`, `intent-unauthorized`, `intent-failed`, `tts-not-supported`, `timeout`. The
  validation ones can also come back as the failed `result` instead.
- **Silence with no end frame never finishes on its own**: with 12 s of silence and no end frame
  the run waited for audio until the run timeout (observed with `timeout: 3`, ended at 3 s; the
  default is 300 s). Jarvis Desk must send the end frame itself after a cap (for example 8 s with
  no `stt-vad-start`, or 15 s in all) and pass a `timeout` of its own (for example 60 s).
- `conversation_id`: always take the one in `run-start` (or `intent-end`) and send it with the
  next turn. Observed: the same id was kept on a follow-up turn. A conversation idles out after
  5 minutes (`helpers/chat_session.py` line 32); an expired id that is a ULID is replaced with a
  fresh one (lines 172-183), so the client must adopt whatever `run-start` says. Another user
  sending someone's conversation id gets `error {"code":"intent-unauthorized","message":"Not
  allowed to continue this conversation"}` then `run-end` (observed).

### 3.4 What speech engine was used

The container had no internet, so `spikes/d0/ha/custom_components/d0_fakes` provides a fake
speech-to-text (16 kHz mono PCM, answers a sentence with the length of audio it got), a plain and
a streaming text-to-speech (a quiet tone, 40 ms per character) and a conversation agent that
streams its reply word by word (`supports_streaming = True`; a reply over 60 characters when the
input contains "long"). Home Assistant's own `demo` speech-to-text could not be used: it only
accepts stereo, and the WebSocket run always declares mono. The VAD (Home Assistant's own
micro-VAD) is real; the test audio was a synthetic voiced signal, which it detected (start at
1050 ms of audio, end at 2370 ms).

## 4. Question 3: does the `tts-end` URL need the bearer token?

**No.** `tts/__init__.py` lines 1845-1894: `TextToSpeechView` (`/api/tts_proxy/{token}`) has
`requires_auth = False`. The token is `secrets.token_urlsafe(16)` plus the extension (line 1314),
so the URL itself is the secret. Tested:

```
no token GET #1: 200 audio/mpeg 2144 bytes
no token GET #2: 200 audio/mpeg 2144 bytes      // a second fetch works too
HEAD: 200 audio/mpeg
made-up token: 404
```

The streaming fetch in section 5 was also made without the header (200). Sending the header does
no harm. The stream is kept for `time_memory` (default 300 s, `tts/const.py`) **after its last
use**: every fetch resets the clock (`tts/__init__.py` lines 855 and 862, cleaned by
`DictCleaning`, lines 1016-1030). Observed: the same URL, fetched at 240, 320, 400 and 620 s after
the turn, answered 200 every time. An unfetched URL goes after 5 to 10 minutes (from the source;
not timed here). Fetch it at once. A fetch through the tunnel still needs the client certificate,
since that is checked before Home Assistant.

Recommendation for D-3: fetch with the same HTTP client as everything else (it carries the client
certificate away from home), do not depend on the bearer header, never log the URL (it is a
capability for at least five minutes), and decode **MP3**: Home Assistant converts the engine's audio to
MP3 by default (`tts/__init__.py` line 129 `_DEFAULT_FORMAT = "mp3"`, with ffmpeg) and a WebSocket
client cannot ask for another format. Use the `mime_type` from the event, not the file extension.

## 5. Question 4: streaming speech

From the source (`default_pipeline.py`):

- `supports_streaming_response` (lines 208-217) is true when the TTS engine accepts streamed
  input (`async_stream_tts_audio` overridden) **and** the conversation agent has
  `supports_streaming`. It is reported in `run-start.tts_output.stream_response` (`run.py` lines
  202-208). `false` means "never streams"; `true` means "will stream if the reply is long enough".
- In `recognize_intent` (lines 771-870) each chat log delta is forwarded as `intent-progress`; the
  pipeline switches to streaming when more than **60 characters** of assistant text have arrived
  (`STREAM_RESPONSE_CHARS`, line 75), or when a tool call follows some text (line 830). It then
  sends `intent-progress {"tts_start_streaming": true}` once and feeds the text to the TTS engine as
  it arrives. A short reply is not streamed (and is cached).
- `tts-start` and `tts-end` still come after `intent-end`, with the same URL; when streaming has
  begun, `tts-start` no longer starts synthesis (line 1164).

Observed, typed turn, streaming pipeline:

| Reply | `stream_response` | `tts_start_streaming` | Audio GET | First audio byte | `intent-end` |
|---|---|---|---|---|---|
| "Done." (6 chars) | true | not sent | at `tts-end`, 57 ms | 97 ms | 56 ms |
| 170 chars, streamed over 1.7 s | true | at 562 ms | at 562 ms | **626 ms** | 1691 ms |
| Same, spoken turn | true | at 2941 ms | at 2941 ms | **2998 ms** | 4063 ms |

So a client that fetches `run-start.tts_output.url` as soon as `tts_start_streaming` arrives hears
the start of a long answer about a second before `intent-end` in this test. The HTTP response is a
progressive MP3 stream that grows while the agent talks; the player must play from a stream, not
wait for the whole file.

Recommendation for D-3: on `tts_start_streaming`, start fetching the URL from `run-start` and play
as bytes arrive; otherwise fetch at `tts-end`. Never fetch twice in one turn.

## 6. Not run here: needs the owner's PC (with exact steps)

Build once on the PC (Rust installed, the repository checked out):

```powershell
cd spikes\d0
cargo build --release
$env:D0_SESSION = "$env:LOCALAPPDATA\d0-session.json"   # outside the repository
```

### 6.1 Sign-in and a turn on the LAN (5 minutes)

```powershell
.\target\release\d0-spike.exe signin --server http://<LAN address>:8123
# open the AUTHORIZE_URL it prints in Edge, log in as yourself
.\target\release\d0-spike.exe turn --text "what time is it" --end-stage intent
.\target\release\d0-spike.exe turn --text "what time is it" --pipeline <Jarvis pipeline id> --audio-out reply.mp3
```

Expected: "signed in", then the event list. Record the `connected in` and `turn took` times.

### 6.2 The tunnel with a client certificate (15 minutes)

The spike reads PEM files; the real app will use the Windows store (see below). From the `.p12`
(OpenSSL ships with Git for Windows):

```powershell
openssl pkcs12 -in me.p12 -clcerts -nokeys -out $env:TEMP\d0-cert.pem
openssl pkcs12 -in me.p12 -nocerts -nodes -out $env:TEMP\d0-key.pem
$env:D0_CLIENT_CERT = "$env:TEMP\d0-cert.pem"; $env:D0_CLIENT_KEY = "$env:TEMP\d0-key.pem"
.\target\release\d0-spike.exe signin --server https://<tunnel host>
.\target\release\d0-spike.exe turn --text "what time is it" --end-stage intent
.\target\release\d0-spike.exe turn --text "what time is it" --audio-out reply.mp3
# then delete both PEM files
```

Check and write down:

1. Edge offers the certificate on the authorize page and the sign-in completes through the tunnel
   (the browser half; it uses the Windows store already).
2. `turn` connects (`auth_ok`) with the certificate, and is refused without it (unset the two
   variables: expect a TLS or 403 error, which D-2 must show as "certificate refused").
3. The audio fetch works through the tunnel with the certificate and no bearer header (add
   `--audio-without-token`).
4. Whether Cloudflare closes an idle WebSocket (leave a `turn` with `--wav` of silence and
   `--no-end-frame --timeout 200` running; note when the socket closes, if before 200 s).

Not covered by the spike: rustls signing with a key that stays in the Windows user store (CNG).
rustls takes a custom `SigningKey`; the `rustls-cng` crate does this. That belongs to D-2 and its
own test on the PC.

### 6.3 LAN against tunnel latency (10 minutes)

Run each ten times, on the LAN and through the tunnel, typed, on the Jarvis pipeline:

```powershell
1..10 | % { .\target\release\d0-spike.exe turn --text "what time is it" --end-stage intent --pipeline <id> } | sls "connected in|turn took"
```

Record the median `connected in` and `turn took`, and the difference between `intent-end` and the
audio's "first byte" line with `--audio-out`.

### 6.4 Does the real Jarvis pipeline stream speech? (5 minutes)

The Jarvis conversation agent sets `_attr_supports_streaming = True`
(`integration/custom_components/jarvis/conversation.py` line 95 in jarvis-core). Streaming also
needs the pipeline's TTS engine to accept streamed input. Run a turn whose answer is long:

```powershell
.\target\release\d0-spike.exe turn --pipeline <Jarvis pipeline id> --text "tell me about the weather this week in some detail" --audio-out reply.mp3
```

Look at `run-start ... stream_response=` (`true` means both sides can stream), whether an
`intent-progress {"tts_start_streaming":true}` line appears, and the "first byte at" time against
`intent-end`. If `stream_response=false`, the TTS engine in the house does not take streamed
input; that is a pipeline setting, not a client change.

### 6.5 A spoken turn with the microphone (optional)

Record a 16 kHz mono 16-bit WAV of a short question (Audacity or `ffmpeg -f dshow`), never commit
it, then `turn --wav question.wav --pipeline <id> --audio-out reply.mp3`. This checks the real
speech-to-text and Home Assistant's VAD on a real voice. Delete the recording afterwards.

### 6.6 Ingress as a non-admin (added for card D-6, 10 minutes)

The desktop architecture recommendation (8 December 2026) has the app read the core's JSON through
Home Assistant ingress as the signed-in person. Home Assistant 2026.11 added a WebSocket command
that gives a non-admin an ingress session. The container used here has no Supervisor, so this was
not run. On the PC, signed in as the household member (not an administrator), through the tunnel:

1. Check the box runs Home Assistant 2026.11 or later (Settings, About).
2. Over the WebSocket, send `{"id": 2, "type": "supervisor/ingress/session", "slug": "<the Jarvis app's slug>"}`
   and record the reply (a `session` value, or the error).
3. Fetch one of the core's JSON routes with the cookie `ingress_session=<session>`:
   `GET <address>/api/hassio_ingress/<ingress token>/<route>`. Record the status code. A 401 or 403
   means the core's `admit()` allow-list (card H-03) does not yet admit that route for a non-admin.
4. Repeat steps 2 and 3 as the owner (an administrator) for comparison.

**Note from card D-6 (source reading, Home Assistant 2026.12.0 and Supervisor 2026.12.1.dev).**
Read the codes in step 3 this way, because the proxies answer before the core does:

- `unauthorized` from step 2 (or from `supervisor/ingress/info`): the app's panel is admin-only and
  the person is not an admin (`hassio/websocket_api.py` `_async_check_ingress_access`). The core
  never sees the request.
- **401** in step 3 comes from the Supervisor, not the core: the cookie is missing, unknown or
  older than 15 minutes since it was last used (`supervisor/api/ingress.py` `handler`,
  `supervisor/ingress.py` `validate_session`).
- **403** is either the Supervisor (admin-only panel, non-admin person) or the core's `admit()`.
  Only a 403 with the panel open to everyone points at `admit()` and card H-03.
- **502** means the app is stopped or not answering; **503** means the ingress token is unknown.
- `supervisor/api` (the old way, with `/ingress/session` or `/addons/<slug>/info`) is admin-only
  in 2026.12 (`@require_admin`), so a non-admin must use `supervisor/ingress/*`.
- The slug and the ingress token need not be typed: `get_panels` lists the app's panel
  (`component_name: "app"`, `config.addon` = slug) for anyone allowed to see it, and
  `{"type": "supervisor/ingress/info", "slug": ...}` gives `ingress_url` (`/api/hassio_ingress/<token>/`)
  and `state`. The app does exactly this; if its panel is hidden from the sidebar's panel list (panel
  turned off) the app cannot find it.
- The Supervisor build read sets `X-Remote-User-Groups` (comma-separated group ids) as well as
  `-Id`, `-Name` and `-Display-Name`, which settles the caution in the core surfaces research if the
  box runs that Supervisor or later. Check it on the box anyway: log the headers the core receives once.

### 6.7 Streamed speech: the flag

A desktop research note says `intent-progress {"tts_start_streaming": true}` was removed in
Home Assistant 2026.10. This spike saw it in 2026.12.0, from source and on the wire (section 5).
The client plays at that flag when `run-start` said `stream_response: true`, and otherwise at
`tts-end`, so it works either way; if the flag is really gone the reply only starts later. Check
6.4 settles it on the real box.

## 7. Notes for D-2, D-3 and D-4

- Status mapping (D-2): `/auth/token` `400 invalid_grant` = signed out; WebSocket
  `{"type":"auth_invalid"}` = signed out; TLS handshake alert or Cloudflare 403 before the upgrade =
  certificate refused; connect timeout = unreachable. A WebSocket close with code 1000 while
  signed in can mean the refresh token was just revoked: refresh, and show "signed out" if that
  gives `invalid_grant`.
- The WebSocket does not need re-authenticating when the access token expires; only new
  connections need a fresh one.
- Typed turns (D-4): `start_stage: "intent"`, `end_stage: "intent"` if no speech is wanted.
- Spoken turns (D-3): start capture on the hotkey, open the run, buffer until `run-start` gives the
  handler id, then send 20 ms frames; send the end frame on a second press or after the cap; stop
  sending at `stt-vad-end`; play from `tts_start_streaming` or `tts-end`; close the turn on
  `run-end` and accept a late `error`.
- TLS: the spike uses rustls with the ring provider (no C toolchain). The ring provider is marked
  deprecated in rustls 0.23.48 for lacking post-quantum key exchange; D-2 should choose between
  ring and aws-lc-rs (which needs CMake and NASM on Windows) knowingly.

## 8. How the spike was run

```sh
docker run -d --name d0-ha --network host -v $CONFIG:/config ghcr.io/home-assistant/home-assistant:2026.12.0
#   $CONFIG holds configuration.yaml (default_config) and custom_components/d0_fakes from spikes/d0/ha
docker exec -i -e D0_ADMIN_PASSWORD=<test value> -e D0_USER_PASSWORD=<test value> d0-ha \
    python3 - --url http://127.0.0.1:8123 < spikes/d0/setup_testhouse.py     # prints pipeline ids
cd spikes/d0 && cargo build
./target/debug/d0-spike signin --server http://<host>:8123 --session /tmp/session.json &
D0_USERNAME=spike D0_PASSWORD=<test value> node browser_login.mjs "<AUTHORIZE_URL>"
./target/debug/d0-spike turn --session /tmp/session.json --pipeline <id> --text "..." --audio-out /tmp/a.mp3 --raw
./target/debug/d0-spike turn --session /tmp/session.json --pipeline <id> --wav voiced.wav --no-end-frame --trailing-silence-ms 4000
```

The container was removed afterwards. No real address, name or token is in this repository; the
passwords were throwaway test values given on the command line.
