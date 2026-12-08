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
};

const el = (id) => document.getElementById(id);

function showStatus(status) {
  el("status").textContent = STATUS_TEXT[status] ?? String(status);
  el("status-dot").className = `dot ${status}`;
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
  await listen("hotkey", (e) => {
    // Push-to-talk arrives with card D-3; for now show that the key reached the app.
    document.body.classList.toggle("listening", e.payload.state === "pressed");
  });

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
