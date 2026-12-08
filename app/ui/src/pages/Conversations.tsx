// Conversations (calm board "clean transcript, Why? on demand"): a short list of threads, and the
// selected one as a plain transcript. Why, the model and the tools sit behind "Why?" and "Technical
// details". A member's words stay hers: the core leaves them out (H-05) and the page says so.

import { useMemo, useState } from "react";
import { hhmm, when } from "../clock";
import { Disclosure, Headline } from "../components/calm";
import { Icon } from "../components/Icon";
import { Empty, Loaded, money, StaleNote, seconds } from "../components/ui";
import { ROUTES } from "../data/routes";
import type { Turn, TurnsPage } from "../data/types";
import { useCore } from "../data/useCore";
import { useAddress, useNow } from "../state/hooks";
import { href } from "../state/route";

export interface Thread {
  id: string;
  turns: Turn[];
  first: Turn;
  last: Turn;
}

/** Turns grouped into threads (oldest turn first inside, newest thread first). */
export function threads(turns: readonly Turn[]): Thread[] {
  const map = new Map<string, Turn[]>();
  for (const t of turns) {
    const id = t.thread_id ?? t.trace_id;
    const list = map.get(id) ?? [];
    list.push(t);
    map.set(id, list);
  }
  const out: Thread[] = [];
  for (const [id, list] of map) {
    list.sort((a, b) => a.ts_start_ms - b.ts_start_ms);
    const first = list[0];
    const last = list[list.length - 1];
    if (first && last) out.push({ id, turns: list, first, last });
  }
  return out.sort((a, b) => b.last.ts_start_ms - a.last.ts_start_ms);
}

export function whoWord(t: Turn): string {
  switch (t.principal) {
    case "owner":
      return "You";
    case "household":
      return "Household";
    case "unattended":
      return "Scheduled";
    default:
      return "Unknown voice";
  }
}

export function placeWord(t: Turn): string {
  if (t.room) return t.room;
  if (t.source === "ha_session") return "Phone or desk";
  if (t.source === "schedule") return "Schedule";
  return t.source.replace(/_/g, " ");
}

function matches(th: Thread, q: string): boolean {
  if (!q) return true;
  const hay = th.turns
    .flatMap((t) => [t.transcript, t.reply, t.room, ...(t.tools ?? []).map((x) => x.name)])
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q.toLowerCase());
}

export function failed(t: Turn): boolean {
  return t.status === "error" || t.status === "abandoned";
}

/** Why Jarvis answered the way he did, in one plain sentence. */
export function whyPlain(t: Turn): string {
  const tools = (t.tools ?? []).map((k) => k.name.replace(/[._]/g, " "));
  const used = tools.length ? ` It used ${tools.join(", ")}.` : "";
  const took = t.first_speakable_ms ? ` First words after ${seconds(t.first_speakable_ms)}.` : "";
  if (failed(t))
    return `It didn't work: ${t.status === "abandoned" ? "the turn was cut short" : "a step failed"}, so nothing changed.${used}`;
  if (t.lane === "local") return `The house's own assistant answered; no model was needed.${used}${took}`;
  return `Answered on the ${t.lane} lane${t.winning_model ? ` by ${t.winning_model}` : ""}.${used}${took}`;
}

function TurnView({ t }: { t: Turn }) {
  const [why, setWhy] = useState(false);
  const bad = failed(t);
  if (t.words_private) {
    return (
      <li className="turn private">
        <span className="mono small dim turn-time">{hhmm(t.ts_start_ms)}</span>
        <div className="dim">
          <Icon name="key" size={13} /> Words private · {placeWord(t)}
        </div>
      </li>
    );
  }
  return (
    <li className="turn">
      <span className="mono small dim turn-time">{hhmm(t.ts_start_ms)}</span>
      <div className="turn-body">
        <div className="turn-you">
          {t.transcript ?? <span className="dim">The words were removed after 30 days.</span>}
        </div>
        {t.reply ? <div className={`voice turn-reply ${bad ? "struck" : ""}`}>{t.reply}</div> : null}
        <div className="turn-marks small">
          {bad ? (
            <span className="tone-bad">
              <Icon name="cross" size={12} stroke={2.4} /> didn't work
            </span>
          ) : null}
          {t.status === "degraded" ? (
            <span className="tone-held">
              <Icon name="hourglass" size={12} stroke={2.2} /> waited for a yes
            </span>
          ) : null}
          <button type="button" className="link-btn" aria-expanded={why} onClick={() => setWhy(!why)}>
            Why?
          </button>
        </div>
        {why ? (
          <div className="why small">
            <p>{whyPlain(t)}</p>
            <Disclosure label="Technical details">
              <dl className="facts small">
                <dt>Lane</dt>
                <dd>{t.lane}</dd>
                <dt>Model</dt>
                <dd className="mono">{t.winning_model ?? "none (local)"}</dd>
                <dt>Tools</dt>
                <dd className="mono">
                  {(t.tools ?? []).map((k) => `${k.name}: ${k.outcome ?? "ok"}`).join("; ") || "none"}
                </dd>
                <dt>Cost</dt>
                <dd className="mono">{money(t.cost_microusd, 4)}</dd>
              </dl>
              <a className="link" href={href("activity", t.trace_id)}>
                What happened, step by step
              </a>
            </Disclosure>
          </div>
        ) : null}
        {bad ? (
          <div className="correction" role="note">
            <div className="small tone-bad">
              <Icon name="cross" size={12} stroke={2.4} /> Correction
            </div>
            <p className="voice">That didn't work, whatever I said at the time. Nothing was changed.</p>
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** "Two replies went wrong today, sir. Both are marked." */
export function conversationsLine(today: readonly Turn[], address: string | null): string {
  const sir = address ? `, ${address}` : "";
  const bad = today.filter(failed).length;
  if (today.length === 0) return `Nothing said today${sir}.`;
  if (bad === 0) return `Everything today went through${sir}.`;
  if (bad === 1) return `One reply went wrong today${sir}. It is marked.`;
  return `${bad} replies went wrong today${sir}. They are marked.`;
}

const FEW = 8;

export function ConversationsPage({ selected }: { selected: string | null }) {
  const entry = useCore<TurnsPage>(ROUTES.turns);
  const address = useAddress();
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const list = useMemo(() => threads(entry.result?.data.turns ?? []), [entry.result]);
  const matching = list.filter((th) => matches(th, q));
  const shown = all || q ? matching : matching.slice(0, FEW);
  const current = list.find((th) => th.id === selected) ?? matching[0];
  const now = useNow(60_000);
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const today = (entry.result?.data.turns ?? []).filter((t) => t.ts_start_ms >= dayStart);
  const groups: { label: string; items: Thread[] }[] = [];
  for (const th of shown) {
    const label = th.last.ts_start_ms >= dayStart ? "Today" : "Earlier";
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(th);
    else groups.push({ label, items: [th] });
  }

  return (
    <div className="calm-page convos">
      <Headline title="Conversations">{conversationsLine(today, address)}</Headline>
      <StaleNote entry={entry} />
      <Loaded entry={entry} reload={entry.reload} what="conversations">
        {() => (
          <div className="two-col narrow-list">
            <section aria-label="Conversation list" className="col-list">
              <label className="search">
                <Icon name="search" size={14} />
                <span className="visually-hidden">Search conversations</span>
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
              </label>
              {matching.length === 0 ? (
                <Empty>Nothing matches. Try a room or a word.</Empty>
              ) : (
                groups.map((g) => (
                  <div key={g.label}>
                    <h2 className="cap dim list-head">{g.label}</h2>
                    <ul className="pick-list">
                      {g.items.map((th) => {
                        const t = th.first;
                        const on = current?.id === th.id;
                        return (
                          <li key={th.id}>
                            <a
                              className={`pick ${on ? "on" : ""}`}
                              href={href("conversations", th.id)}
                              aria-current={on ? "true" : undefined}
                            >
                              <span className="pick-title">
                                {t.words_private ? (
                                  <span className="dim">
                                    <Icon name="key" size={12} /> {whoWord(t)} · private
                                  </span>
                                ) : (
                                  (t.transcript ?? "(words removed)")
                                )}
                              </span>
                              {th.turns.some(failed) ? (
                                <span className="tone-bad" title="Something didn't work">
                                  <Icon name="cross" size={12} stroke={2.4} />
                                  <span className="visually-hidden">something didn't work</span>
                                </span>
                              ) : null}
                              <span className="small dim pick-meta">
                                {placeWord(t)} · {when(th.last.ts_start_ms, now)}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
              {!q && matching.length > FEW ? (
                <button type="button" className="link-btn" onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show all (${matching.length})`}
                </button>
              ) : null}
              <p className="small dim foot-note">Words are kept 30 days.</p>
            </section>
            <section aria-label="Selected conversation" className="col-detail">
              {current ? (
                <div className="thread panel-flat">
                  <div className="thread-head">
                    <h2>
                      {current.first.words_private
                        ? `${whoWord(current.first)}'s words are private`
                        : (current.first.transcript ?? "Conversation")}
                    </h2>
                    <span className="small dim">
                      {placeWord(current.first)} · {current.turns.length}{" "}
                      {current.turns.length === 1 ? "turn" : "turns"}
                    </span>
                  </div>
                  {current.turns.some((t) => t.words_private) ? (
                    <p className="small dim">
                      What was said stays with them. You can see when and where, and whether anything changed.
                    </p>
                  ) : null}
                  <ol className="turns-list">
                    {current.turns.map((t) => (
                      <TurnView key={t.trace_id} t={t} />
                    ))}
                  </ol>
                </div>
              ) : (
                <Empty>Pick a conversation to read it.</Empty>
              )}
            </section>
          </div>
        )}
      </Loaded>
    </div>
  );
}
