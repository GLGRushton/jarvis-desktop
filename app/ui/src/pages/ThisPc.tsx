// This PC (card D-11): the four things Jarvis may do on this computer, each switched on here by
// the person and off until then; the apps he may open; and what he has done or been refused.
// Decisions that need a yes are made in the house's approvals before a command is ever sent, so
// there is nothing to approve on this page.

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { hhmm } from "../clock";
import { Icon } from "../components/Icon";
import { Cap, Empty, StatusWord, type Tone } from "../components/ui";
import { errorText, invoke, listen, type Unlisten } from "../shell/bridge";
import "./ThisPc.css";

export type Capability = "media" | "volume" | "apps" | "lock";
export type Channel = "off" | "waiting" | "connecting" | "listening" | "error";

export interface Recent {
  seq: number;
  at_ms: number;
  action: string;
  outcome: "done" | "refused" | "failed";
  reason: string | null;
}

export interface AllowedApp {
  id: string;
  name: string;
  path: string;
}

export interface ThisPcView {
  switches: Record<Capability, boolean>;
  apps: AllowedApp[];
  device_name: string;
  notify_service: string;
  channel: Channel;
  note: string | null;
  supported: boolean;
  recent: Recent[];
}

const api = {
  get: () => invoke<ThisPcView>("this_pc_get"),
  set: (capability: Capability, on: boolean) => invoke<ThisPcView>("this_pc_set", { capability, on }),
  pick: () => invoke<string | null>("this_pc_pick_app"),
  add: (name: string, path: string) => invoke<ThisPcView>("this_pc_add_app", { name, path }),
  remove: (id: string) => invoke<ThisPcView>("this_pc_remove_app", { id }),
  setName: (name: string) => invoke<ThisPcView>("this_pc_set_name", { name }),
};

/** The shell's `this_pc` event carries the whole view. It is not in the shared event map, which
 * belongs to the shell's other cards, so this page types it locally. */
const onView = listen as unknown as (event: "this_pc", handler: (v: ThisPcView) => void) => Unlisten;

export const SWITCHES: { cap: Capability; label: string; detail: string }[] = [
  {
    cap: "media",
    label: "Media keys",
    detail: "Play or pause, next, previous and stop, as your keyboard's media keys do.",
  },
  {
    cap: "volume",
    label: "Volume",
    detail: "Up, down, mute, or set to a level, on the speakers Windows is using.",
  },
  {
    cap: "apps",
    label: "Open apps",
    detail: "Only the apps on your list below, by the name you give them.",
  },
  { cap: "lock", label: "Lock this PC", detail: "As Windows+L. He cannot unlock it." },
];

const ACTION_WORDS: Record<string, string> = {
  "media.play_pause": "Play or pause",
  "media.next": "Next track",
  "media.previous": "Previous track",
  "media.stop": "Stop",
  "volume.up": "Volume up",
  "volume.down": "Volume down",
  "volume.mute": "Mute",
  "volume.set": "Set volume",
  "app.open": "Open an app",
  "pc.lock": "Lock",
};

/** A plain name for an action from the closed set. */
export function actionWord(action: string): string {
  return ACTION_WORDS[action] ?? "Something unknown";
}

const REASONS: Record<string, string> = {
  not_a_command: "not a command for this PC",
  unsupported_version: "sent by a newer Jarvis",
  malformed: "the request was not well formed",
  unknown_action: "not something he may do here",
  switched_off: "switched off here",
  app_not_allowed: "that app is not on your list",
  duplicate: "already handled",
  too_many: "too many in a minute",
  not_supported: "not supported on this system",
  failed: "Windows could not do it",
};

/** The outcome in glyph and words, never colour alone. */
export function outcomeOf(r: Pick<Recent, "outcome" | "reason">): { tone: Tone; text: string } {
  if (r.outcome === "done") return { tone: "ok", text: "Done" };
  const why = r.reason ? (REASONS[r.reason] ?? r.reason) : "";
  if (r.outcome === "failed") return { tone: "bad", text: why ? `Failed: ${why}` : "Failed" };
  return { tone: "warn", text: why ? `Refused: ${why}` : "Refused" };
}

/** What the channel's state means for the person. */
export function channelOf(c: Channel, anyOn: boolean): { tone: Tone; text: string } {
  switch (c) {
    case "listening":
      return { tone: "ok", text: "Jarvis can reach this PC" };
    case "connecting":
      return { tone: "info", text: "Connecting" };
    case "waiting":
      return { tone: "muted", text: "Waiting for the house" };
    case "error":
      return { tone: "bad", text: "Not connected" };
    default:
      return anyOn ? { tone: "info", text: "Starting" } : { tone: "muted", text: "Everything is off" };
  }
}

/** A name to start from: the program's file name without `.exe`, spaced and capitalised. */
export function suggestName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? "";
  const stem = file
    .replace(/\.exe$/i, "")
    .replace(/[_\-.]+/g, " ")
    .trim();
  if (!stem) return "";
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function Switch({
  label,
  detail,
  on,
  busy,
  onChange,
}: {
  label: string;
  detail: string;
  on: boolean;
  busy: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="tpc-switch">
      <span className="tpc-switch-text">
        <span className="tpc-switch-label">{label}</span>
        <span className="small dim">{detail}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={on}
        disabled={busy}
        aria-checked={on}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    </label>
  );
}

function AddApp({ onAdded, busy }: { onAdded: (v: ThisPcView) => void; busy: boolean }) {
  const [path, setPath] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const choose = async () => {
    setNote(null);
    try {
      const picked = await api.pick();
      if (picked) {
        setPath(picked);
        setName(suggestName(picked));
      }
    } catch (e) {
      setNote(errorText(e));
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!path) return;
    try {
      onAdded(await api.add(name, path));
      setPath(null);
      setName("");
      setNote(null);
    } catch (err) {
      setNote(errorText(err));
    }
  };

  return (
    <form className="tpc-add" onSubmit={add}>
      {path ? (
        <>
          <div className="field">
            <label htmlFor="tpc-app-name">Name Jarvis will use</label>
            <input id="tpc-app-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <p className="small dim mono tpc-path">{path}</p>
          </div>
          <div className="row">
            <button type="submit" className="btn pri" disabled={busy || !name.trim()}>
              Add to the list
            </button>
            <button type="button" className="btn ghost" onClick={() => setPath(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={choose}>
          <Icon name="plug" size={15} />
          Choose a program…
        </button>
      )}
      {note ? (
        <p className="small tone-bad" role="alert">
          {note}
        </p>
      ) : null}
    </form>
  );
}

function DeviceName({ view, onSaved }: { view: ThisPcView; onSaved: (v: ThisPcView) => void }) {
  const [name, setName] = useState(view.device_name);
  const [note, setNote] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onSaved(await api.setName(name));
      setNote(null);
    } catch (err) {
      setNote(errorText(err));
    }
  };
  return (
    <form className="tpc-name" onSubmit={save}>
      <div className="field">
        <label htmlFor="tpc-device">This PC's name in Home Assistant</label>
        <div className="row">
          <input id="tpc-device" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={name.trim() === view.device_name}>
            Rename
          </button>
        </div>
        <p className="small dim">
          Jarvis reaches it through <span className="mono">{view.notify_service}</span>. Home Assistant may
          spell names with accents differently; its Developer tools show the exact name.
        </p>
      </div>
      {note ? (
        <p className="small tone-bad" role="alert">
          {note}
        </p>
      ) : null}
    </form>
  );
}

export default function ThisPc() {
  const [view, setView] = useState<ThisPcView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get()
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    load();
    return onView("this_pc", (v) => setView(v));
  }, [load]);

  const run = async (fn: () => Promise<ThisPcView>) => {
    setBusy(true);
    try {
      setView(await fn());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!view) {
    return (
      <div className="tpc">
        <h1>This PC</h1>
        {error ? (
          <div className="panel error-panel" role="alert">
            <StatusWord tone="bad">This page needs the app</StatusWord>
            <p>{error}</p>
          </div>
        ) : (
          <p className="loading">Reading this PC's settings…</p>
        )}
      </div>
    );
  }

  const anyOn = Object.values(view.switches).some(Boolean);
  const channel = channelOf(view.channel, anyOn);

  return (
    <div className="tpc">
      <div className="page-head">
        <div>
          <Cap className="dim">{view.device_name}</Cap>
          <h1>This PC</h1>
        </div>
        <StatusWord tone={channel.tone}>{channel.text}</StatusWord>
      </div>
      {view.note ? <p className="small tone-bad">{view.note}</p> : null}
      {view.supported ? null : (
        <p className="panel tpc-note" role="status">
          Not supported on this system: Jarvis can only act on Windows. Anything he asks is refused here.
        </p>
      )}

      <p className="tpc-lead">
        Jarvis can do only what you switch on below, and only while this app is running and connected. If it
        is not, his request fails rather than waiting. He cannot type, read your clipboard, open links or
        files, or run anything that is not on your list.
      </p>

      <section className="tpc-section">
        <h3 className="cap tick">What he may do</h3>
        <div className="panel tpc-switches">
          {SWITCHES.map((s) => (
            <Switch
              key={s.cap}
              label={s.label}
              detail={s.detail}
              on={view.switches[s.cap]}
              busy={busy}
              onChange={(on) => run(() => api.set(s.cap, on))}
            />
          ))}
        </div>
      </section>

      <section className="tpc-section">
        <h3 className="cap tick">Apps he may open</h3>
        {view.apps.length === 0 ? (
          <Empty>No apps yet. Add the ones you would like Jarvis to open for you.</Empty>
        ) : (
          <ul className="tpc-apps">
            {view.apps.map((a) => (
              <li key={a.id} className="panel tpc-app">
                <div className="tpc-app-text">
                  <span className="tpc-switch-label">{a.name}</span>
                  <span className="small dim mono tpc-path" title={a.path}>
                    {a.id} · {a.path}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn ghost small-btn"
                  disabled={busy}
                  aria-label={`Remove ${a.name}`}
                  onClick={() => run(() => api.remove(a.id))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {view.switches.apps || view.apps.length === 0 ? null : (
          <p className="small dim">Open apps is switched off, so Jarvis cannot open these yet.</p>
        )}
        <AddApp busy={busy} onAdded={setView} />
      </section>

      <section className="tpc-section">
        <h3 className="cap tick">Recently</h3>
        {view.recent.length === 0 ? (
          <Empty>Nothing yet. What Jarvis does here, or is refused, shows up in this list.</Empty>
        ) : (
          <table className="tpc-recent">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Action</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {view.recent.map((r) => {
                const o = outcomeOf(r);
                return (
                  <tr key={r.seq}>
                    <td className="mono">{hhmm(r.at_ms)}</td>
                    <td>{actionWord(r.action)}</td>
                    <td>
                      <StatusWord tone={o.tone}>{o.text}</StatusWord>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <details className="tpc-section tpc-more">
        <summary className="cap">How Jarvis reaches this PC</summary>
        <p className="small dim">
          When you switch something on, this PC is added to Home Assistant as a device of yours, like a phone
          with the companion app. Jarvis sends it a notification, and this app does it only if it passes every
          check above. Each result goes back to the house. To take the PC out of Home Assistant altogether,
          switch everything off, then delete the device in Home Assistant's Mobile App integration.
        </p>
        <DeviceName key={view.device_name} view={view} onSaved={setView} />
      </details>
    </div>
  );
}
