# This PC (card D-11)

What Jarvis may do on a PC running Jarvis Desk, how the core asks, and the rules the app applies.
The owner approved exactly four actions for v1. Links, clipboard, typing and files stay off.

| Capability (switch) | Actions |
|---|---|
| `media` | `media.play_pause`, `media.next`, `media.previous`, `media.stop` |
| `volume` | `volume.up`, `volume.down`, `volume.mute` (toggles), `volume.set` with `percent` 0 to 100 |
| `apps` | `app.open` with `app`: an id from the person's allow-list |
| `lock` | `pc.lock` |

Every switch is off until the person turns it on, on the This PC page. Nothing is registered with
Home Assistant while all four are off.

## The mechanism: Home Assistant's `mobile_app` local push channel

The app talks only to Home Assistant, as the signed-in person, and a non-admin cannot subscribe to
custom events. So the PC uses the API the official companion apps use, which any signed-in person
may use:

1. **Register.** When the first switch goes on, the app posts to `/api/mobile_app/registrations`
   with the person's access token: `app_id: com.jarvis.desk`, a random `device_id` made once and
   kept in `this-pc.json`, `device_name` (the computer's name unless the person renames it), and
   `app_data: {"push_websocket_channel": true}` with **no** `push_url`. Home Assistant creates a
   device owned by that person and answers `201 {"webhook_id": ...}`. The webhook id is a secret
   and is kept in Windows Credential Manager. Registering again with the same `device_id` updates
   the same device. A new device name registers again.
2. **Listen.** The app opens a WebSocket of its own, signs in as the person and sends
   `{"id": 1, "type": "mobile_app/push_notification_channel", "webhook_id": "<id>", "support_confirm": true}`.
   Home Assistant checks the webhook belongs to this user.
3. **Receive.** A call to `notify.mobile_app_<device>` arrives as
   `{"id": 1, "type": "event", "event": {"message": ..., "data": {...}, "hass_confirm_id": "<hex>"}}`.
   The app confirms it at once with
   `{"id": n, "type": "mobile_app/push_notification_confirm", "webhook_id": "<id>", "confirm_id": "<hex>"}`,
   then checks it (below) and runs it or refuses it.
4. **Report.** Each outcome is posted to the device's webhook as `fire_event`
   (`jarvis_desk_action_result`, below), and a diagnostic sensor (`Jarvis actions`) says what is
   switched on and which app ids exist.

When the app is not running or not connected there is no channel, and the notify call fails at
once with Home Assistant's "not connected to local push notifications" error. Nothing is queued:
the registration has no cloud push URL, so there is nowhere else for it to go. If a delivered
notification is not confirmed within 10 s, Home Assistant tears the channel down and its fallback
(cloud push) fails for the same reason; the PC reconnects and the next call reaches it.

### Evidence in Home Assistant 2026.12.0

Read from `ghcr.io/home-assistant/home-assistant:2026.12.0`
(`/usr/src/homeassistant/homeassistant/...`):

| Claim | Where |
|---|---|
| Registration is an ordinary authenticated view: any signed-in user, no admin check | `helpers/http.py:133,139` (`requires_auth = True`); `components/mobile_app/http_api.py:49-106` |
| The device belongs to the user who registered; re-registering with the same `device_id` updates it | `mobile_app/http_api.py:132,138-143`; `mobile_app/config_flow.py:36-42,58-60` |
| Registration also adds a `device_tracker` to the person | `mobile_app/config_flow.py:46-56` |
| `app_data.push_websocket_channel: true` is a valid key and enables the notify service without a cloud URL | `mobile_app/const.py:110-121`; `mobile_app/util.py:60-66` |
| The notify service is `notify.mobile_app_<slugify(device_name)>`, and passes `data` through | `notify/legacy.py:233-253,283`; `mobile_app/notify.py:146-156,203-216` |
| The channel command needs no admin, only that the webhook is the caller's; a second channel replaces the first | `mobile_app/websocket_api.py:23-49,88-128` (106-107) |
| Event shape and `hass_confirm_id` | `mobile_app/websocket_api.py:119-120`; `websocket_api/messages.py:107-109`; `mobile_app/push_notification.py:33-62` |
| Confirm within 10 s or the channel is torn down and the fallback runs | `mobile_app/push_notification.py:10,42-54,64-74`; `mobile_app/websocket_api.py:52-85` |
| No channel and no `push_url`: the call raises, nothing queued | `mobile_app/notify.py:231-255` |
| The fallback needs `push_url`, which we never send | `mobile_app/notify.py:257-304` |
| `fire_event` through the webhook fires on the bus with the registering user as context | `mobile_app/webhook.py:317-335`; `mobile_app/helpers.py:125-127` |
| `register_sensor` again updates the existing sensor | `mobile_app/webhook.py:525-625` |
| `os_version` is read directly when the device is built, so it is always sent | `mobile_app/helpers.py:207-215` |

Rejected alternatives: `jarvis_desk.*` services or custom events need a custom integration on the
box, and a non-admin cannot subscribe to custom events; polling the core through ingress adds a
write path to the core and a delay; a listener on the PC is a new inbound port.

## Message format (for the core plugin)

Call the notify service with the person's PC as the target:

```yaml
action: notify.mobile_app_<device>      # shown on the PC's This PC page
data:
  message: jarvis_desk                  # required by notify; ignored by the app
  data:
    jarvis_desk: 1                      # protocol version, a number
    id: "c-8f2e1a"                      # unique per command: 1-64 of A-Z a-z 0-9 - _ . :
    action: volume.set                  # one of the ten names above
    percent: 30                         # volume.set only: integer 0-100
    # app: music_player                 # app.open only: an id from the PC's sensor
```

Rules for `data`: exactly these keys and no others (`app` only with `app.open`, `percent` only
with `volume.set`). An unknown key, such as a path, makes the whole command malformed. Never send a
path or a command line: the PC opens only the path the person picked for that id.

The service call failing (`HomeAssistantError`, "not connected to local push notifications") means
the PC is off, asleep or the app is closed. Say so; do not retry in a loop.

Each outcome comes back as an event on Home Assistant's bus (subscribe with the core's own token):

```json
{
  "event_type": "jarvis_desk_action_result",
  "data": {
    "protocol": 1,
    "device_id": "<the PC's mobile_app device_id>",
    "id": "c-8f2e1a",
    "action": "volume.set",
    "outcome": "done",
    "reason": null
  }
}
```

`outcome` is `done`, `refused` or `failed`. `reason` for a refusal: `not_a_command`,
`unsupported_version`, `malformed`, `unknown_action`, `switched_off`, `app_not_allowed`,
`duplicate`, `too_many`, `not_supported` (not Windows); for a failure: `failed`. `id` and `action`
are echoed only when they were valid, otherwise `null`. Expect it within a second or two; treat no
answer within 10 s as unknown, not as done.

What is switched on: the sensor `sensor.<device>_jarvis_actions` (diagnostic). Its state is the
number of capabilities on; its attributes are `{"protocol": 1, "actions": ["media", ...], "apps":
[{"id": "music_player", "name": "Music player"}]}` (apps listed only while `apps` is on). Use it
to offer only what will work, never to skip the PC's own checks.

Anything the core marks as needing a person's yes is approved in the core's approvals **before**
the notify call. The PC has no decision path and asks nobody.

## Safety rules the app applies

A command runs only if all of these hold, checked in this order:

1. It arrived on this PC's own push channel: a WebSocket the app opened to Home Assistant, signed
   in as the person, subscribed with the webhook only that person owns.
2. `data.jarvis_desk` is `1`, `id` is well formed, `action` is one of the ten names, and the
   fields are exactly the ones that action takes.
3. The id has not been seen on this channel (the last 256 are remembered; a refused id is
   remembered too, so it can never run later).
4. The person has switched that capability on.
5. For `app.open`, the id is on the person's allow-list. The program run is the path stored with
   that id in `this-pc.json` in the app's config folder, which must still be an absolute `.exe`
   path that exists. Nothing from the message is passed to it.
6. Fewer than 20 actions ran in the last minute.

Everything else is refused, reported back and never executed. Logs carry the action name and the
outcome only; the recent list on the page is in memory only and holds the time, action and
outcome.

Trust boundary: Home Assistant decides who may call `notify.mobile_app_<device>`. Any Home
Assistant user or automation that can call notify services can send a command; the switches and
the allow-list bound what that can do. The core is expected to be the only sender.

## What only a real PC and box can show

- Registration, the channel and `notify.mobile_app_<device>` on the real Home Assistant, as the
  owner and as a non-admin person, at home and through the tunnel with the client certificate.
- The extra `device_tracker` on the person: it reports no location, so it should stay `unknown`
  and not change presence. Check the person's state after registering.
- `SendInput` media and volume keys with a real player, and whether a full-screen game or an
  elevated window in front blocks them (UIPI makes `SendInput` fail; the outcome says `failed`).
- `volume.set` on the default output through Core Audio, with Bluetooth and USB outputs.
- `LockWorkStation`, `ShellExecuteW` for a picked program, and the file picker over the main window.
- That a notification sent while the app is closed fails at once in the core, and nothing arrives
  when the app starts again.
