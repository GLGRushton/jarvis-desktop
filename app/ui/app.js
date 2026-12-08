// Jarvis Desk window. Plain script, no framework: the shell does the work and sends events.
//
// Events from the shell: "status" (connection status), "hotkey" ({state}), "reply" ({text}),
// "update" ({kind, version?, message?}). Commands: get_status, send_text, app_version,
// hotkey_label, check_for_update, install_update.
"use strict";

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;
const listen = tauri.event.listen;

const STATUS_TEXT = {
  not_set_up: "Not set up yet",
  signed_out: "Signed out: the login was refused or has expired",
  unreachable: "Home Assistant cannot be reached",
  certificate_refused: "The client certificate was refused",
  connected: "Connected",
  connecting: "Connecting…",
};

const PHASE_TEXT = { idle: "", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking…" };
const WAKE_TEXT = { off: "", listening: "Wake word on", triggered: "Heard you", streaming: "Wake word: sending" };

const el = (id) => document.getElementById(id);

function showStatus(status) {
  el("status").textContent = STATUS_TEXT[status] ?? String(status);
  el("status-dot").className = `dot ${status}`;
  if (status === "not_set_up" || status === "signed_out") el("setup").hidden = false;
}

async function loadSettings() {
  const s = await invoke("get_settings");
  el("addr-home").value = s.addresses[0] ?? "";
  el("addr-away").value = s.addresses[1] ?? "";
  el("cert").value = s.client_certificate ?? "";
  el("pipeline").value = s.pipeline ?? "";
  el("speak").checked = s.speak_replies;
  el("wake").checked = s.wake_word;
  return s;
}

async function saveSettings() {
  const s = await invoke("get_settings");
  s.addresses = [el("addr-home").value, el("addr-away").value].map((v) => v.trim()).filter(Boolean);
  s.client_certificate = el("cert").value.trim() || null;
  s.pipeline = el("pipeline").value.trim() || null;
  s.speak_replies = el("speak").checked;
  await invoke("save_settings", { new: s });
}

async function guarded(fn) {
  try {
    await fn();
  } catch (err) {
    showReply(String(err), true);
  }
}

function showReply(text, isError) {
  const reply = el("reply");
  reply.textContent = text;
  reply.classList.toggle("error", Boolean(isError));
}

function showUpdate(event) {
  const box = el("update");
  const text = el("update-text");
  const install = el("update-install");
  install.hidden = true;
  box.hidden = false;
  switch (event.kind) {
    case "checking":
      text.textContent = "Checking for updates…";
      break;
    case "up_to_date":
      text.textContent = "Jarvis Desk is up to date.";
      break;
    case "available":
      text.textContent = `Version ${event.version} is ready.`;
      install.hidden = false;
      break;
    case "installing":
      text.textContent = `Installing ${event.version}. Jarvis Desk will restart.`;
      break;
    case "failed":
      text.textContent = `Update check failed: ${event.message}`;
      break;
    default:
      box.hidden = true;
  }
}

async function start() {
  await listen("status", (e) => showStatus(e.payload));
  await listen("reply", (e) => showReply(e.payload.text, false));
  await listen("update", (e) => showUpdate(e.payload));
  await listen("voice", (e) => {
    el("phase").textContent = PHASE_TEXT[e.payload] ?? "";
    document.body.classList.toggle("listening", e.payload === "listening");
  });
  await listen("wake", (e) => {
    el("wake-state").textContent = WAKE_TEXT[e.payload] ?? "";
  });
  await listen("turn", (e) => {
    const t = e.payload;
    if (t.kind === "heard") el("heard").textContent = `You: ${t.text}`;
    if (t.kind === "failed") showReply(`That did not work (${t.code}).`, true);
  });

  await loadSettings();
  el("save").addEventListener("click", () => guarded(saveSettings));
  el("signin").addEventListener("click", () =>
    guarded(async () => {
      await saveSettings();
      showReply("Finish signing in in your browser.", false);
      await invoke("sign_in");
      showReply("Signed in.", false);
      el("setup").hidden = true;
    }),
  );
  el("token-signin").addEventListener("click", () =>
    guarded(async () => {
      await saveSettings();
      await invoke("sign_in_with_token", { token: el("token").value });
      el("token").value = "";
      el("setup").hidden = true;
    }),
  );
  el("signout").addEventListener("click", () => guarded(() => invoke("sign_out")));
  el("wake").addEventListener("change", (e) =>
    guarded(() => invoke("set_wake_word", { on: e.target.checked })),
  );
  el("settings").addEventListener("click", () => {
    el("setup").hidden = !el("setup").hidden;
  });
  el("talk").addEventListener("click", () => guarded(() => invoke("push_to_talk")));

  showStatus(await invoke("get_status"));
  el("version").textContent = `v${await invoke("app_version")}`;
  const hotkey = await invoke("hotkey_label");
  el("hotkey").textContent = hotkey ? `Hotkey: ${hotkey}` : "Hotkey unavailable";

  el("ask").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = el("text");
    const text = input.value;
    try {
      await invoke("send_text", { text });
      input.value = "";
    } catch (err) {
      showReply(String(err), true);
    }
  });

  el("update-install").addEventListener("click", async () => {
    try {
      await invoke("install_update");
    } catch (err) {
      showUpdate({ kind: "failed", message: String(err) });
    }
  });
}

start().catch((err) => showReply(String(err), true));
