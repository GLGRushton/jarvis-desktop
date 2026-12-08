// The tray flyout (card D-9): state, mute, wake word, do not disturb, and what is waiting on you.

import { useState } from "react";
import { countdown } from "../clock";
import { Wordmark } from "../components/Chrome";
import { Icon, type IconName } from "../components/Icon";
import { StateGlyph } from "../components/Orb";
import { RiskBadge } from "../components/ui";
import { HOUSE_PAGES } from "../data/routes";
import { errorText } from "../shell/bridge";
import { shell, soft } from "../shell/commands";
import { severityOf, whoAsked } from "../state/approvals";
import { desk } from "../state/desk";
import { useCaption, useNow, usePending } from "../state/hooks";
import { applyQuiet, useDesk } from "../state/runtime";

function Toggle({
  icon,
  label,
  on,
  detail,
  onChange,
}: {
  icon: IconName;
  label: string;
  on: boolean;
  detail: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`toggle ${on ? "on" : ""}`}
      aria-pressed={on}
      onClick={() => onChange(!on)}
    >
      <Icon name={icon} size={16} />
      <span className="toggle-label">{label}</span>
      <span className="small">{detail}</span>
    </button>
  );
}

export function Flyout() {
  const at = useNow(1000);
  const c = useCaption(at);
  const status = useDesk((s) => s.status);
  const muted = useDesk((s) => s.muted);
  const dnd = useDesk((s) => s.doNotDisturb);
  const wake = useDesk((s) => s.wake);
  const { pending } = usePending(at);
  const [note, setNote] = useState<string | null>(null);

  // The shell answers with both switches and tells every window (`quiet`); apply the answer here
  // too, so this window does not wait for its own event.
  const setMuted = async (on: boolean) => {
    try {
      applyQuiet(await shell.setMuted(on));
      setNote(null);
    } catch (e) {
      setNote(errorText(e));
    }
  };
  const setDnd = async (on: boolean) => {
    try {
      applyQuiet(await shell.setDoNotDisturb(on));
      setNote(null);
    } catch (e) {
      setNote(errorText(e));
    }
  };
  const setWake = async (on: boolean) => {
    setNote(on ? "Turning the wake word on…" : null);
    try {
      await shell.setWakeWord(on);
      desk.dispatch({ type: "wake", wake: on ? "listening" : "off" });
      setNote(null);
    } catch (e) {
      setNote(errorText(e));
    }
  };

  return (
    <div className="flyout-surface">
      <div className="flyout panel">
        <div className="flyout-head">
          <span className={`st-${c.state}`}>
            <StateGlyph state={c.state} size={32} />
          </span>
          <div>
            <Wordmark />
            <div className="small dim" role="status">
              {c.label} ·{" "}
              {status === "connected"
                ? "House connected"
                : status === "connecting"
                  ? "Connecting"
                  : "Not connected"}
            </div>
          </div>
        </div>
        <div className="toggles">
          <Toggle
            icon={muted ? "micOff" : "mic"}
            label="Mute mic"
            on={muted}
            detail={muted ? "No listening, no speech" : "Off"}
            onChange={setMuted}
          />
          <Toggle
            icon="wave"
            label="Wake word"
            on={wake !== "off"}
            detail={wake === "off" ? "Off" : muted ? "Paused while muted" : "Hey Jarvis"}
            onChange={setWake}
          />
          <Toggle
            icon="moon"
            label="Do not disturb"
            on={dnd}
            detail={dnd ? "Toasts held, no pill" : "Off"}
            onChange={setDnd}
          />
        </div>
        {note ? (
          <p className="small dim" role="status">
            {note}
          </p>
        ) : null}
        <h2 className="cap tone-held">Waiting on you ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="small dim">Nothing waiting.</p>
        ) : (
          <ul className="flyout-list">
            {pending.slice(0, 4).map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="flyout-item"
                  onClick={() => void soft(() => shell.openHousePage(HOUSE_PAGES.approval(a.id)))}
                >
                  <span>
                    <b>{a.summary}</b>
                    <span className="small dim">
                      <RiskBadge severity={severityOf(a)} /> {whoAsked(a).split(" · ")[0]}
                    </span>
                  </span>
                  <span className="mono small">{countdown(Date.parse(a.expiresAt) - at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flyout-foot">
          <button
            type="button"
            className="btn pri"
            onClick={() => void soft(() => shell.openMainAt("/home"))}
          >
            Open Jarvis
          </button>
          <button type="button" className="btn" onClick={() => void soft(() => shell.quit())}>
            <Icon name="power" size={14} />
            Quit
          </button>
        </div>
      </div>
    </div>
  );
}
