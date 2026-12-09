// The pill (card D-9): a 380 x 96 caption, bottom centre, always on top, never focused. The shell
// shows it while Jarvis is active and hides it 1.3 s after he goes idle; this page only draws it.

import { countdown } from "../clock";
import { Icon } from "../components/Icon";
import { StateGlyph } from "../components/Orb";
import { HOUSE_PAGES } from "../data/routes";
import { shell, soft } from "../shell/commands";
import { leftMs, titleOf } from "../state/approvals";
import type { OrbState } from "../state/caption";
import { useCaption, useNow, usePending } from "../state/hooks";
import { useAppInfo, useDesk } from "../state/runtime";

const LABEL: Partial<Record<OrbState, string>> = {
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  held: "Waiting for your yes",
};

export function Pill() {
  const at = useNow(500);
  const c = useCaption(at);
  const voice = useDesk((s) => s.voice);
  const { talkHotkey: hotkey } = useAppInfo();
  const { pending } = usePending(at);
  const held = pending[0];
  const key = hotkey ? hotkey.replace(/\+/g, " ") : "the hotkey";
  const state: OrbState = voice !== "idle" ? c.state : held ? "held" : c.state;
  const sub =
    state === "listening"
      ? `Let go, or press ${key} again, to send`
      : state === "thinking"
        ? "Working on it"
        : state === "speaking"
          ? `Press ${key} to stop him · the reply stays in the window`
          : state === "held"
            ? "Approve on your phone or here"
            : "";
  const line = state === "held" && held && voice === "idle" ? titleOf(held) : c.caption;
  return (
    <div className={`pill-surface st-${state}`} role="status" aria-live="polite">
      <span className={`pill-glyph st-${state}`}>
        <StateGlyph state={state} size={44} />
      </span>
      <div className="pill-words">
        <div className={`cap st-${state}`}>{LABEL[state] ?? c.label}</div>
        <div className={`pill-line ${c.spoken && state === "speaking" ? "voice" : ""}`}>{line}</div>
        {sub ? <div className="pill-sub small dim">{sub}</div> : null}
      </div>
      {state === "speaking" ? (
        <button
          type="button"
          className="btn icon-btn"
          aria-label="Stop speaking"
          onClick={() => void shell.pushToTalk()}
        >
          <Icon name="stop" size={14} stroke={2.4} />
        </button>
      ) : state === "held" && held ? (
        <div className="pill-held">
          <button
            type="button"
            className="btn pri small-btn"
            onClick={() => void soft(() => shell.openHousePage(HOUSE_PAGES.approval(held.id)))}
          >
            Review
          </button>
          <span className="mono small">{countdown(leftMs(held, at))}</span>
        </div>
      ) : null}
    </div>
  );
}
