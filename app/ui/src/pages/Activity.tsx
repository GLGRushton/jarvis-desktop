// Activity (calm board "one line per turn, story in a drawer"): one line in Jarvis's voice, three
// numbers, a switch, and one row per turn. The turn's story opens in a drawer: what was said, what
// happened step by step in plain words, and the span waterfall behind "Technical details".

import { useMemo, useState } from "react";
import { hhmm, when } from "../clock";
import { Disclosure, Drawer, Headline, Segmented } from "../components/calm";
import { Icon } from "../components/Icon";
import { Empty, Loaded, money, StaleNote, seconds } from "../components/ui";
import { HOUSE_PAGES, ROUTES, turnRoute } from "../data/routes";
import type { Turn, TurnDetail, TurnsPage } from "../data/types";
import { useCore } from "../data/useCore";
import { shell, soft } from "../shell/commands";
import { useNow } from "../state/hooks";
import { href, navigate } from "../state/route";
import { failed, placeWord, whoWord, wordsOf } from "../state/turns";
import { percentiles, plainSteps, waterfall } from "../state/waterfall";

type Show = "all" | "problems" | "you" | "household";

export function problem(t: Turn): boolean {
  return t.status !== "ok";
}

const SHOWS: Record<Show, (t: Turn) => boolean> = {
  all: () => true,
  problems: problem,
  you: (t) => t.principal === "owner",
  household: (t) => t.principal !== "owner",
};

/** "41 turns today. One didn't work: the pollen count." */
export function activityLine(today: readonly Turn[]): string {
  const n = today.length;
  if (n === 0) return "Nothing yet today.";
  const head = `${n} ${n === 1 ? "turn" : "turns"} today.`;
  const bad = today.filter(failed);
  const first = bad[0];
  if (!first) return `${head} All of them worked.`;
  if (bad.length === 1) {
    const what = first.wordsPrivate ? "a private one" : (first.said ?? "one").replace(/^what's /i, "");
    return `${head} One didn't work: ${what}.`;
  }
  return `${head} ${bad.length} didn't work.`;
}

function Story({ id, onClose }: { id: string; onClose: () => void }) {
  const entry = useCore<TurnDetail>(turnRoute(id));
  const t = entry.result?.data;
  return (
    <Drawer
      label="What happened"
      onClose={onClose}
      head={<span className="mono small dim">{t ? when(t.startedMs) : ""}</span>}
    >
      <Loaded entry={entry} reload={entry.reload} what="the turn">
        {(d) => {
          const turn = d;
          const words = wordsOf(d);
          const steps = plainSteps(d.spans);
          const { bars, totalMs } = waterfall(d.spans);
          return (
            <div className="story">
              <h2>
                {!d.contentVisible
                  ? `${whoWord(turn)}'s words are private`
                  : (words.said ?? (d.contentRemoved ? "Words removed" : "No words were kept"))}
              </h2>
              {words.reply ? <p className="voice">{words.reply}</p> : null}
              {failed(turn) ? (
                <p className="tone-bad small">
                  <Icon name="cross" size={12} stroke={2.4} /> Didn't work
                </p>
              ) : null}
              {steps.length > 0 ? (
                <ol className="steps" aria-label="What happened, step by step">
                  {steps.map((s, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: steps have no id and never reorder.
                    <li key={i} className={`step-${s.status}`}>
                      <span aria-hidden="true">
                        {s.status === "ok" ? "✓" : s.status === "cancelled" ? "⊘" : "✗"}
                      </span>
                      <span className="visually-hidden">{s.status}: </span>
                      {s.text}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="small dim">
                  {turn.lane === "local"
                    ? "The house's own assistant answered; there are no steps to show."
                    : "No steps were kept for this turn."}
                </p>
              )}
              <div className="row">
                <button
                  type="button"
                  className="btn pri"
                  onClick={() => void soft(() => shell.openHousePage(HOUSE_PAGES.turn(turn.id)))}
                >
                  <Icon name="external" size={15} />
                  Open in the house viewer
                </button>
              </div>
              <Disclosure label="Technical details">
                {bars.length > 0 ? (
                  <>
                    <div className="small dim">
                      Span waterfall · <span className="mono">{seconds(totalMs)} total</span>
                    </div>
                    <ol className="waterfall">
                      {bars.map((b, i) => (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: spans carry no id; two can share a name and start, and the list never reorders.
                          key={`${b.span.name}-${b.span.offsetMs}-${i}`}
                          className={`wf-row kind-${b.kind}`}
                        >
                          <div className="wf-label" style={{ paddingLeft: `${b.depth * 10}px` }}>
                            <span className="mono">{b.span.name}</span>
                            <span className="visually-hidden"> {b.span.status}</span>
                            <span className="mono small dim wf-dur">
                              {b.durationMs >= 1000 ? seconds(b.durationMs) : `${b.durationMs} ms`}
                            </span>
                          </div>
                          <div className="wf-track" aria-hidden="true">
                            <span
                              className="wf-bar"
                              style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : null}
                <dl className="facts small">
                  <dt>Lane</dt>
                  <dd>{turn.lane}</dd>
                  <dt>Hedge</dt>
                  <dd>{turn.hedge ?? "none"}</dd>
                  <dt>Model</dt>
                  <dd className="mono">{d.spans.find((s) => s.model)?.model ?? "none (local)"}</dd>
                  <dt>Calls</dt>
                  <dd className="mono">
                    {turn.modelCalls ?? 0} model · {turn.toolCalls ?? 0} tool
                  </dd>
                  <dt>Cost</dt>
                  <dd className="mono">{money(turn.costMicroUsd, 4)}</dd>
                  <dt>Turn</dt>
                  <dd className="mono">{turn.id}</dd>
                </dl>
              </Disclosure>
            </div>
          );
        }}
      </Loaded>
    </Drawer>
  );
}

const FEW = 7;

export function ActivityPage({ selected }: { selected: string | null }) {
  const entry = useCore<TurnsPage>(ROUTES.turns);
  const at = useNow(15_000);
  const [show, setShow] = useState<Show>("all");
  const [all, setAll] = useState(false);
  const turns = entry.result?.data.turns ?? [];
  const today = useMemo(() => {
    const start = new Date(at).setHours(0, 0, 0, 0);
    return turns.filter((t) => t.startedMs >= start);
  }, [turns, at]);
  const matching = today.filter(SHOWS[show]);
  const rows = all ? matching : matching.slice(0, FEW);
  const { p50 } = percentiles(today);
  const problems = today.filter(failed);
  const spent = today.reduce((s, t) => s + (t.costMicroUsd ?? 0), 0);
  const close = () => navigate("/activity");

  return (
    <div className="calm-page activity">
      <Headline title="Activity">{activityLine(today)}</Headline>
      {problems[0] ? (
        <a className="link small head-link" href={href("activity", problems[0].id)}>
          See what happened
        </a>
      ) : null}
      <StaleNote entry={entry} />
      <Loaded entry={entry} reload={entry.reload} what="turns">
        {() => (
          <>
            <section className="glance" aria-label="Today at a glance">
              <div className="glance-card">
                <div className="glance-num">{seconds(p50).replace(/\.(\d)\d s$/, ".$1 s")}</div>
                <div className="dim">typical reply</div>
              </div>
              <button
                type="button"
                className={`glance-card ${problems.length ? "bad" : ""}`}
                aria-pressed={show === "problems"}
                onClick={() => setShow(show === "problems" ? "all" : "problems")}
              >
                <div className="glance-num">
                  {problems.length ? <Icon name="cross" size={20} stroke={2.6} className="tone-bad" /> : null}
                  {problems.length}
                </div>
                <div className="dim">{problems.length === 1 ? "problem today" : "problems today"}</div>
              </button>
              <div className="glance-card">
                <div className="glance-num">{money(spent)}</div>
                <div className="dim">spent today</div>
              </div>
            </section>
            <section aria-label="Turns" className="turn-rows">
              <div className="rows-head">
                <Segmented
                  label="Show"
                  value={show}
                  onChange={setShow}
                  options={[
                    { id: "all", label: "All" },
                    { id: "problems", label: "Problems" },
                    { id: "you", label: "You" },
                    { id: "household", label: "Household" },
                  ]}
                />
                <span className="small dim">Today · newest first</span>
              </div>
              {rows.length === 0 ? (
                <Empty>Nothing here today.</Empty>
              ) : (
                <ul className="line-rows">
                  {rows.map((t) => (
                    <li key={t.id}>
                      <a
                        className={`line-row ${selected === t.id ? "on" : ""}`}
                        href={href("activity", t.id)}
                        aria-current={selected === t.id ? "true" : undefined}
                      >
                        <span className="mono dim">{hhmm(t.startedMs)}</span>
                        <span className="line-words">
                          {t.wordsPrivate ? `${whoWord(t)} · private` : (t.said ?? "–")}
                        </span>
                        <span className="small dim">{placeWord(t)}</span>
                        <span className="small line-mark">
                          {failed(t) ? (
                            <span className="tone-bad">
                              <Icon name="cross" size={12} stroke={2.4} /> didn't work
                            </span>
                          ) : t.status === "degraded" ? (
                            <span className="tone-held">
                              <Icon name="hourglass" size={12} stroke={2.2} /> waited for a yes
                            </span>
                          ) : null}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {matching.length > FEW ? (
                <button type="button" className="link-btn" onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show all (${matching.length})`}
                </button>
              ) : null}
            </section>
          </>
        )}
      </Loaded>
      {selected ? <Story id={selected} onClose={close} /> : null}
    </div>
  );
}
