// The summon bar (card D-9): a launcher over any app. Ask Jarvis, jump to a page, or talk. Lives in
// its own window at #/summon (Ctrl Alt J, the shell's hotkey), and inside the main window as an
// overlay (Ctrl K).

import { useEffect, useMemo, useRef, useState } from "react";
import { ask, HoldToTalk, hold } from "../components/Conversation";
import { Icon } from "../components/Icon";
import { Orb } from "../components/Orb";
import { HOUSE_PAGES } from "../data/routes";
import { listen } from "../shell/bridge";
import { shell, soft } from "../shell/commands";
import { useCaption, useMode, useNow, usePending } from "../state/hooks";
import { navigate } from "../state/route";
import { useDesk } from "../state/runtime";
import { type Suggestion, suggestions } from "./suggest";

export function Summon({ onClose, inWindow }: { onClose: () => void; inWindow?: boolean }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [asked, setAsked] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const at = useNow(1000);
  const { pending } = usePending(at);
  const lines = useDesk((s) => s.lines);
  const voice = useDesk((s) => s.voice);
  const status = useDesk((s) => s.status);
  const c = useCaption(at);
  const { mode } = useMode();
  const spaceHeld = useRef(false);
  const list = useMemo(
    () => suggestions(query, pending, lines, { simple: mode === "simple" }),
    [query, pending, lines, mode],
  );
  const lastReply = asked
    ? [...lines].reverse().find((l) => l.who === "jarvis" || l.who === "failed")
    : undefined;
  const answered =
    asked !== null &&
    lastReply !== undefined &&
    lines.indexOf(lastReply) > lines.findLastIndex((l) => l.text === asked && l.who === "you");

  useEffect(() => {
    input.current?.focus();
    if (inWindow) return;
    // The shell sends this each time the bar is shown: start clean, ready to type.
    return listen("summon-shown", () => {
      setQuery("");
      setAsked(null);
      setIndex(0);
      input.current?.focus();
    });
  }, [inWindow]);

  const open = (path: string) => {
    if (inWindow) navigate(path);
    else void soft(() => shell.openMainAt(path));
    close();
  };

  const close = () => {
    if (spaceHeld.current) {
      spaceHeld.current = false;
      hold(false);
    }
    setQuery("");
    setAsked(null);
    if (inWindow) onClose();
    else void soft(() => shell.summonHide());
  };

  // Hold Space in an empty input to talk (D40); typing a space anywhere else is just a space.
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === " " && spaceHeld.current) {
      e.preventDefault();
      spaceHeld.current = false;
      hold(false);
    }
  };

  const run = async (s: Suggestion | undefined) => {
    if (!s) return;
    if (s.path) return open(s.path);
    if (s.approvalId) {
      await soft(() => shell.openHousePage(HOUSE_PAGES.approval(s.approvalId ?? "")));
      return close();
    }
    if (s.text) {
      setAsked(s.text);
      setQuery("");
      await ask(s.text);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === " " && (spaceHeld.current || (query === "" && e.target === input.current))) {
      e.preventDefault();
      if (!e.repeat && !spaceHeld.current) {
        spaceHeld.current = true;
        hold(true);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(list.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Tab" && list.some((s) => s.kind === "jump")) {
      e.preventDefault();
      const jumps = list.map((s, i) => (s.kind === "jump" ? i : -1)).filter((i) => i >= 0);
      const next = jumps.find((i) => i > index) ?? jumps[0] ?? 0;
      setIndex(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void run(list[index] ?? list[0]);
    }
  };

  const activeId = list[index] ? `sg-${list[index].id}` : undefined;

  const body = (
    <div
      className="summon panel"
      role="dialog"
      aria-modal={inWindow ? true : undefined}
      aria-label="Ask Jarvis, or jump to a page"
      onKeyDown={onKey}
      onKeyUp={onKeyUp}
    >
      <div className="summon-head">
        <span className="summon-orb">
          <Orb state={c.state} size={36} scale={0.36} />
        </span>
        <label htmlFor="summon-input" className="visually-hidden">
          Ask Jarvis, or jump to a page
        </label>
        <input
          ref={input}
          id="summon-input"
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          placeholder={
            voice === "listening" ? "Listening… let go of Space to send" : "Ask Jarvis, or hold Space to talk"
          }
          role="combobox"
          aria-expanded={list.length > 0}
          aria-controls="summon-list"
          aria-activedescendant={activeId}
          autoComplete="off"
          enterKeyHint="go"
        />
        <span className={`chip st-${c.state}`}>
          <span className="dot" aria-hidden="true" />
          {c.label}
        </span>
      </div>
      {asked ? (
        <div className="summon-answer" role="status" aria-live="polite">
          <div className="small dim">You · typed</div>
          <div className="bubble">{asked}</div>
          {answered && lastReply ? (
            <div className={lastReply.who === "failed" ? "tone-bad" : "voice reply"}>{lastReply.text}</div>
          ) : (
            <div className="dim">{voice === "thinking" ? "Thinking…" : "Sending…"}</div>
          )}
          <div className="row">
            <button type="button" className="btn" onClick={() => open("/home")}>
              Open in Jarvis
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="cap dim summon-cap">
            {list.length ? "Suggestions" : "Type to ask, or a page name to jump"}
          </div>
          <div id="summon-list" className="summon-list" role="listbox" aria-label="Suggestions">
            {list.map((s, i) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the input owns the keyboard (combobox pattern).
              <div
                key={s.id}
                tabIndex={-1}
                id={`sg-${s.id}`}
                role="option"
                aria-selected={i === index}
                className={`summon-item ${i === index ? "on" : ""}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => void run(s)}
              >
                <span className="summon-icon" aria-hidden="true">
                  <Icon
                    name={
                      s.kind === "ask"
                        ? "dot"
                        : s.kind === "jump"
                          ? "arrowRight"
                          : s.kind === "approval"
                            ? "hourglass"
                            : "clock"
                    }
                    size={16}
                  />
                </span>
                <span className="summon-text">
                  <b>{s.title}</b>
                  <span className="small dim">{s.detail}</span>
                </span>
                <kbd>
                  {s.kind === "ask" ? "Enter" : s.kind === "jump" ? "Tab" : i === index ? "Enter" : ""}
                </kbd>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="summon-foot small">
        <span>
          <kbd>Enter</kbd> send
        </span>
        <span>
          <kbd>Tab</kbd> jump to a page
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
        <HoldToTalk className="small-btn" />
        <span className="summon-conn dim">
          <span className={`dot ${status === "connected" ? "ok" : "bad"}`} aria-hidden="true" />
          {status === "connected" ? "House connected" : "Not connected"}
        </span>
      </div>
    </div>
  );

  if (!inWindow) return body;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; Esc does too.
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc is handled inside the dialog.
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && close()}>
      {body}
    </div>
  );
}

export function SummonWindow() {
  return (
    <div className="summon-surface">
      <Summon onClose={() => {}} />
    </div>
  );
}
