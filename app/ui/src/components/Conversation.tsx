// The current conversation and the ask bar. Typed turns go through `send_text`. Voice two ways:
// `push_to_talk` toggles (press to talk, press again to send, press while he speaks to stop him:
// decision D9), and hold-to-talk (`talk_hold`, D40) talks while a button or Space is held.

import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { hhmm, now } from "../clock";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import { failureText } from "../state/caption";
import { desk, type Line } from "../state/desk";
import { useAppInfo, useDesk } from "../state/runtime";
import { Icon } from "./Icon";

export function talkLabel(voice: string): { label: string; icon: "mic" | "send" | "stop" } {
  if (voice === "listening") return { label: "Send now", icon: "send" };
  if (voice === "speaking") return { label: "Stop speaking", icon: "stop" };
  return { label: "Talk", icon: "mic" };
}

/** The toggle (D9). Its title says how it works, since it is not a hold. */
export function TalkButton({ big }: { big?: boolean }) {
  const voice = useDesk((s) => s.voice);
  const muted = useDesk((s) => s.muted);
  const { talkHotkey: hotkey } = useAppInfo();
  const t = talkLabel(voice);
  return (
    <button
      type="button"
      className={`btn ${voice === "idle" || voice === "thinking" ? "pri" : ""} ${big ? "big" : ""}`}
      onClick={() => void shell.pushToTalk()}
      disabled={muted && voice === "idle"}
      aria-pressed={voice === "listening"}
      title={muted ? "Muted" : "Press to talk, press again to send"}
    >
      <Icon name={t.icon} size={16} stroke={2} />
      {t.label}
      {hotkey && big ? <kbd>{hotkey.replace(/\+/g, " ")}</kbd> : null}
    </button>
  );
}

/** What the hold-to-talk button says. */
export function holdLabel(voice: string, muted: boolean, holding: boolean): string {
  if (muted && voice === "idle") return "Muted";
  if (voice === "listening") return holding ? "Listening… let go to send" : "Listening…";
  if (voice === "speaking") return "Stop speaking";
  return "Hold to talk";
}

/** Space or Enter on the focused button holds, like the pointer; key repeat is ignored. */
export function isHoldKey(e: { key: string; repeat?: boolean }): boolean {
  return (e.key === " " || e.key === "Enter") && !e.repeat;
}

/** Start or end a hold. Safe to call twice: the shell ignores a repeat down or a stray up. */
export function hold(on: boolean): void {
  desk.dispatch({ type: "holding", on });
  void shell.talkHold(on).catch(() => {
    // An older shell without talk_hold: fall back to the toggle on the way down.
    if (on) void shell.pushToTalk();
  });
}

/** Hold to talk (D40): talk while the pointer or Space is held, send on release. */
export function HoldToTalk({ className = "" }: { className?: string }) {
  const voice = useDesk((s) => s.voice);
  const muted = useDesk((s) => s.muted);
  const holding = useDesk((s) => s.holding);
  const down = useRef(false);
  const start = () => {
    if (down.current) return;
    down.current = true;
    hold(true);
  };
  const end = () => {
    if (!down.current) return;
    down.current = false;
    hold(false);
  };
  // Leaving the page mid-hold ends the hold, so the microphone is never left open.
  useEffect(
    () => () => {
      if (down.current) hold(false);
    },
    [],
  );
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isHoldKey(e)) {
      if (e.key === " " || e.key === "Enter") e.preventDefault();
      return;
    }
    e.preventDefault();
    start();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      end();
    }
  };
  const on = voice === "listening" && holding;
  return (
    <button
      type="button"
      className={`btn hold ${on ? "pri" : ""} ${className}`}
      aria-pressed={on}
      disabled={muted && voice === "idle"}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={end}
    >
      <Icon name={voice === "speaking" ? "stop" : "mic"} size={16} stroke={2} />
      {holdLabel(voice, muted, holding)}
    </button>
  );
}

export async function ask(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  desk.dispatch({ type: "typed", text: clean, at: now() });
  try {
    await shell.sendText(clean);
    return true;
  } catch (err) {
    desk.dispatch({ type: "typed_failed", message: errorText(err), at: now() });
    return false;
  }
}

export function AskBar({
  placeholder = "Type to Jarvis…",
  id = "ask",
  talk = true,
}: {
  placeholder?: string;
  id?: string;
  /** Show the talk toggle beside Send (off where a hold-to-talk button sits next to it). */
  talk?: boolean;
}) {
  const [text, setText] = useState("");
  const status = useDesk((s) => s.status);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const sent = text;
    setText("");
    const ok = await ask(sent);
    if (!ok && sent.trim()) setText(sent);
  };
  return (
    <form className="askbar" onSubmit={submit} autoComplete="off">
      <label htmlFor={id} className="visually-hidden">
        Message Jarvis
      </label>
      <input
        id={id}
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={status === "connected" || status === null ? placeholder : "Jarvis Desk isn't connected"}
        enterKeyHint="send"
      />
      <button type="submit" className="btn icon-btn" aria-label="Send" disabled={!text.trim()}>
        <Icon name="send" size={16} stroke={2} />
      </button>
      {talk ? (
        <button
          type="button"
          className="btn icon-btn"
          aria-label="Talk"
          title="Press to talk, press again to send"
          onClick={() => void shell.pushToTalk()}
        >
          <Icon name="mic" size={16} stroke={2} />
        </button>
      ) : null}
    </form>
  );
}

function LineView({ line }: { line: Line }) {
  if (line.who === "you") {
    return (
      <div className="line line-you">
        <div className="bubble">{line.text}</div>
        <div className="line-meta mono">
          {hhmm(line.at)} · {line.via === "typed" ? "typed" : "spoken"}
        </div>
      </div>
    );
  }
  if (line.who === "failed") {
    return (
      <div className="line line-failed" role="alert">
        <Icon name="cross" size={14} stroke={2.2} />
        <span>
          {line.via === "typed" && !/^[a-z_]+$/.test(line.text) ? line.text : failureText(line.text)}{" "}
          <span className="mono dim small">{/^[a-z_]+$/.test(line.text) ? line.text : ""}</span>
        </span>
      </div>
    );
  }
  return (
    <div className="line line-jarvis">
      <div className="voice">{line.text}</div>
      <div className="line-meta mono">{hhmm(line.at)}</div>
    </div>
  );
}

export function ConversationLines({ empty }: { empty: string }) {
  const lines = useDesk((s) => s.lines);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lines.length > 0) end.current?.scrollIntoView?.({ block: "end" });
  }, [lines.length]);
  if (lines.length === 0) return <p className="empty">{empty}</p>;
  return (
    <div className="lines" aria-live="polite" aria-relevant="additions">
      {lines.map((l) => (
        <LineView key={l.id} line={l} />
      ))}
      <div ref={end} />
    </div>
  );
}
