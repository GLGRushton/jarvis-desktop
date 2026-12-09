// Jarvis (calm board "Jarvis: upgrades, skills, memory"): what Jarvis is changing about himself,
// what he can do, and what he remembers, as three tabs. Each tab shows a short list and one
// selected thing; gate checks, tools and commits sit behind "Technical details". Installing an
// upgrade is decided on the house's approval page, like every other approval. Everything here
// reads the core's own JSON (proposals, changelog, plugins, memory; core PR 203) as it is sent.

import { useState } from "react";
import { countdown, dayMonth } from "../clock";
import { ask } from "../components/Conversation";
import { Disclosure, Drawer, Headline } from "../components/calm";
import { Icon, type IconName } from "../components/Icon";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { HOUSE_PAGES, ROUTES } from "../data/routes";
import type {
  Catalog,
  Change,
  ChangelogPage,
  Gap,
  MemoryFact,
  MemoryPage,
  PluginsPage,
  Proposal,
  ProposalsPage,
} from "../data/types";
import { useCore } from "../data/useCore";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import { useAddress, useNow } from "../state/hooks";
import { JARVIS_TABS, type JarvisTab, jarvisHref, navigate } from "../state/route";

/** The four steps the owner sees; the core's own states map onto them. */
export const STEPS = ["Planned", "Built", "Tested", "Ready"] as const;

/** Which of {@link STEPS} a proposal has reached (0-3); -1 before a plan exists. */
export function stepOf(state: string): number {
  switch (state) {
    case "planning":
    case "awaiting_plan_approval":
      return 0;
    case "building":
      return 1;
    case "gating":
      return 2;
    case "awaiting_approval":
    case "awaiting_secret":
    case "loading":
    case "on_trial":
    case "kept":
      return 3;
    default:
      return -1;
  }
}

/** The core's end states: these leave the list and show in "What changed recently". */
const ENDED = new Set(["kept", "reverted", "rejected", "declined", "blocked", "expired"]);

export interface Word {
  word: string;
  tone: "held" | "info" | "ok" | "bad" | "muted";
  icon: IconName;
}

/** Whether the proposal waits on the owner: a plan, the gate's result, a credential, or a lesson's tap. */
export function waitsOnOwner(p: Pick<Proposal, "state" | "waitingForPlanTap">): boolean {
  return (
    p.waitingForPlanTap ||
    p.state === "awaiting_approval" ||
    p.state === "awaiting_plan_approval" ||
    p.state === "awaiting_secret" ||
    p.state === "offered"
  );
}

export function stateWord(
  p: Pick<Proposal, "state" | "expiresAt" | "waitingForPlanTap"> & { trial: { endsAt: string } | null },
  at: number,
): Word {
  if (p.waitingForPlanTap) return { word: "Ready to plan", tone: "held", icon: "hourglass" };
  switch (p.state) {
    case "awaiting_approval":
    case "awaiting_plan_approval":
    case "offered":
      return { word: "Ready for your yes", tone: "held", icon: "hourglass" };
    case "awaiting_secret":
      return { word: "Needs a password", tone: "held", icon: "key" };
    case "on_trial": {
      const ends = p.trial?.endsAt ?? p.expiresAt;
      const days = ends ? Math.max(0, Math.ceil((Date.parse(ends) - at) / 86_400_000)) : null;
      return {
        word: days === null ? "On trial" : `On trial, ${days} ${days === 1 ? "day" : "days"} left`,
        tone: "info",
        icon: "flask",
      };
    }
    case "kept":
      return { word: "Kept", tone: "ok", icon: "check" };
    case "reverted":
      return { word: "Undone", tone: "bad", icon: "undo" };
    case "building":
    case "gating":
    case "planning":
    case "loading":
      return { word: "Being built", tone: "info", icon: "refresh" };
    case "waiting_for_owner":
      return { word: "Someone else said yes", tone: "held", icon: "hourglass" };
    case "noticed":
      return { word: "Idea", tone: "muted", icon: "ring" };
    default:
      return { word: p.state.replace(/_/g, " "), tone: "muted", icon: "ring" };
  }
}

function title(s: string): string {
  return s ? (s[0]?.toUpperCase() ?? "") + s.slice(1) : s;
}

/** A lesson's noticed line is "kind: text" (core proposals page); keep the text. */
function lessonText(noticed: string): string {
  const i = noticed.indexOf(": ");
  return i > 0 && i < 20 ? noticed.slice(i + 2) : noticed;
}

/** The proposal's name: its title, its plan's title, what it changes, or what was noticed. */
export function proposalName(p: Proposal): string {
  const raw =
    p.title ??
    p.plan?.title ??
    p.subject?.name.replace(/[-_]/g, " ") ??
    (p.noticed ? (p.origin.kind === "lesson" ? lessonText(p.noticed) : p.noticed) : null) ??
    "An upgrade";
  return title(raw);
}

/** One line in the Upgrades list: a proposal, an idea Jarvis could build, or something undone. */
export interface Item {
  id: string;
  name: string;
  word: Word;
  proposal?: Proposal;
  gap?: Gap;
  undone?: Change;
}

export function upgradeItems(
  d: ProposalsPage,
  changes: readonly Change[],
  gaps: readonly Gap[],
  at: number,
): Item[] {
  const live = d.proposals.filter((p) => !ENDED.has(p.state));
  const items: Item[] = live.map((p) => ({
    id: p.id,
    name: proposalName(p),
    word: stateWord(p, at),
    proposal: p,
  }));
  // Things it waits on first, then what is being built or tried, then ideas.
  const order = (i: Item) => (i.word.tone === "held" ? 0 : i.word.tone === "info" ? 1 : 2);
  items.sort((a, b) => order(a) - order(b));
  const said = new Set(d.proposals.map((p) => p.noticed).filter(Boolean));
  for (const g of gaps) {
    if (g.offer || !g.latest || said.has(g.latest)) continue;
    items.push({
      id: `gap-${g.key}`,
      name: title(g.latest),
      word: { word: "Idea", tone: "muted", icon: "ring" },
      gap: g,
    });
  }
  const week = 14 * 86_400_000;
  for (const c of changes) {
    if (c.state !== "reverted" || at - Date.parse(c.at) > week) continue;
    items.push({
      id: `undone-${c.id}`,
      name: title(c.title ?? c.subject?.name ?? "A change"),
      word: { word: `Undone, ${dayMonth(Date.parse(c.at))}`, tone: "bad", icon: "undo" },
      undone: c,
    });
  }
  return items;
}

function Progress({ state }: { state: string }) {
  const at = stepOf(state);
  if (at < 0) return null;
  return (
    <ol className="progress" aria-label="Progress">
      {STEPS.map((s, i) => (
        <li
          key={s}
          className={i < at ? "done" : i === at ? "now" : ""}
          aria-label={`${s}: ${i < at ? "done" : i === at ? "now" : "not yet"}`}
          aria-current={i === at ? "step" : undefined}
        >
          <span className="progress-dot" aria-hidden="true" />
          {s}
        </li>
      ))}
    </ol>
  );
}

/** "You've asked me when the bins go out 4 times since 14 Nov, sir." */
export function noticedLine(p: Proposal, gaps: readonly Gap[], address: string | null): string {
  const sir = address ? `, ${address}` : "";
  switch (p.origin.kind) {
    case "gap": {
      const g = gaps.find((x) => x.latest === p.noticed);
      const what = p.noticed ? `“${p.noticed}”` : "for this";
      if (g?.firstMs && g.count > 1)
        return `You've asked me ${what} ${g.count} times since ${dayMonth(g.firstMs)}${sir}.`;
      return `You asked me ${what} and I couldn't do it${sir}.`;
    }
    case "lesson":
      return p.noticed ? `You told me: ${lessonText(p.noticed)}` : `You corrected me${sir}.`;
    case "replan":
      return `You sent my last plan back with a note${sir}. This is the new one.`;
    case "retrial":
      return `I undid this by mistake${sir}, so it gets one more trial.`;
    default:
      return `You asked me for this${sir}.`;
  }
}

const CHANGE_WORD: Record<string, string> = {
  kept: "kept",
  reverted: "undone",
  rejected: "didn't pass its checks",
  declined: "you said no",
  blocked: "blocked",
  expired: "lapsed",
};

export function changeWord(c: Pick<Change, "state" | "reason" | "entry">): string {
  if (c.state === "rejected" && c.reason && c.reason !== "gate_failed") return "not kept";
  return CHANGE_WORD[c.state] ?? c.state.replace(/_/g, " ");
}

async function openPage(path: string, setNote: (n: string | null) => void) {
  try {
    await shell.openHousePage(path);
    setNote(null);
  } catch (e) {
    setNote(errorText(e));
  }
}

function UpgradeDetail({ item, gaps }: { item: Item; gaps: readonly Gap[] }) {
  const at = useNow(30_000);
  const address = useAddress();
  const [note, setNote] = useState<string | null>(null);
  const p = item.proposal;
  if (!p) {
    const c = item.undone;
    const g = item.gap;
    return (
      <section className="detail-card" aria-label={item.name}>
        <h2>
          {item.name}{" "}
          <span className={`small tone-${item.word.tone}`}>
            <Icon name={item.word.icon} size={13} stroke={2} /> {item.word.word}
          </span>
        </h2>
        {c ? <p>I undid this change; everything is as it was before it.</p> : null}
        {g ? (
          <>
            <div className="cap dim">What I noticed</div>
            <p className="voice">
              {g.count > 1 && g.firstMs
                ? `You've asked me this ${g.count} times since ${dayMonth(g.firstMs)}.`
                : "You asked me this and I couldn't do it."}
            </p>
            <p className="small dim">I'll offer to learn it if it keeps coming up.</p>
          </>
        ) : null}
      </section>
    );
  }
  const g = p.gate;
  const ran = g ? g.checksPassed + g.checksFailed : 0;
  const approval = p.plan?.approvalId ?? p.waitingApprovalIds[0];
  const waiting = waitsOnOwner(p);
  const target = p.waitingForPlanTap || !approval ? HOUSE_PAGES.proposals : HOUSE_PAGES.approval(approval);
  return (
    <section className="detail-card" aria-label={item.name}>
      <h2>
        {item.name}{" "}
        <span className={`small tone-${item.word.tone}`}>
          <Icon name={item.word.icon} size={13} stroke={2} /> {item.word.word}
        </span>
      </h2>
      <Progress state={p.state} />
      <div className="cap dim">What I noticed</div>
      <p className="voice">{noticedLine(p, gaps, address)}</p>
      {p.plan?.summary ? (
        <>
          <div className="cap dim">What I'd change</div>
          <p>{p.plan.summary}</p>
        </>
      ) : null}
      {g && ran > 0 ? (
        <p className={g.checksFailed === 0 ? "tone-ok" : "tone-bad"}>
          <Icon name={g.checksFailed === 0 ? "check" : "cross"} size={14} stroke={2.4} />{" "}
          {g.checksFailed === 0
            ? `Tested: all ${ran} checks passed${g.regressed === 0 ? ", nothing got worse" : ""}.`
            : `Tested: ${g.checksFailed} of ${ran} checks failed.`}
        </p>
      ) : null}
      {p.trial ? (
        <p>
          On trial: {p.trial.relevantTurns} {p.trial.relevantTurns === 1 ? "turn" : "turns"} used it so far;
          it ends {dayMonth(Date.parse(p.trial.endsAt))}.
        </p>
      ) : null}
      {waiting ? (
        <div className="decision-actions">
          <button type="button" className="btn pri" onClick={() => void openPage(target, setNote)}>
            {p.waitingForPlanTap ? "Plan it on the house's page…" : "Approve on the house's page…"}
          </button>
          <span className="small dim">
            {note ?? (p.expiresAt ? `The offer stands for ${countdown(Date.parse(p.expiresAt) - at)}.` : "")}
          </span>
        </div>
      ) : null}
      <div className="detail-foot">
        <Disclosure label="Technical details">
          <dl className="facts small">
            <dt>Proposal</dt>
            <dd className="mono">
              {p.id}
              {p.tier !== null ? ` · tier ${p.tier}` : ""}
              {g ? ` · attempt ${g.attempt}` : ""}
            </dd>
            {p.subject ? (
              <>
                <dt>Changes</dt>
                <dd className="mono">
                  {p.subject.kind} {p.subject.name}
                  {p.subject.commit ? ` · ${p.subject.commit.slice(0, 7)}` : ""}
                </dd>
              </>
            ) : null}
            {g ? (
              <>
                <dt>Gate</dt>
                <dd className="mono">
                  {g.checksPassed}/{g.checksTotal} passed · golden {g.goldenBefore}→{g.goldenAfter}
                  {g.regressed > 0 ? ` · ${g.regressed} worse` : ""}
                  {g.fixed > 0 ? ` · ${g.fixed} fixed` : ""}
                </dd>
                {g.reviewer ? (
                  <>
                    <dt>Reviewer</dt>
                    <dd>{g.reviewer.replace(/_/g, " ")}</dd>
                  </>
                ) : null}
              </>
            ) : null}
            {p.trial ? (
              <>
                <dt>Trial</dt>
                <dd className="mono">
                  {p.trial.relevantTurns} turns · {p.trial.hardSignals} hard signals
                  {p.trial.extended ? " · extended" : ""}
                </dd>
              </>
            ) : null}
            <dt>Started</dt>
            <dd className="mono">{dayMonth(Date.parse(p.createdAt))}</dd>
          </dl>
        </Disclosure>
      </div>
    </section>
  );
}

/** Why self-change is shut or frozen, in plain words; null while it is open. */
export function selfChangeNote(d: Pick<ProposalsPage, "shut" | "frozen" | "selfChange">): string | null {
  if (d.shut === "key_not_wrapped")
    return "I can't change myself until the house's recovery contact is set. It's one setting in Home Assistant.";
  if (d.shut) return `I can't change myself just now (${d.shut.replace(/_/g, " ")}).`;
  if (d.frozen) return "Changes to me are paused. Nothing new is built or tried until they're resumed.";
  return null;
}

function ChangeLog({ onClose }: { onClose: () => void }) {
  const entry = useCore<ChangelogPage>(ROUTES.changelog);
  return (
    <Drawer label="What changed recently" head={<h2>What changed recently</h2>} onClose={onClose}>
      <Loaded entry={entry} reload={entry.reload} what="what changed">
        {(d) =>
          d.changes.length === 0 ? (
            <Empty>Nothing has changed yet.</Empty>
          ) : (
            <ul className="quiet-list">
              {d.changes.map((c) => (
                <li key={c.id}>
                  <span className="mono small dim">{dayMonth(Date.parse(c.at))}</span>{" "}
                  {title(c.title ?? c.subject?.name ?? "A change")}: {changeWord(c)}.
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Drawer>
  );
}

function Upgrades({ selected }: { selected: string | null }) {
  const entry = useCore<ProposalsPage>(ROUTES.proposals);
  const gapsEntry = useCore<{ gaps: Gap[] }>(ROUTES.gaps);
  const changes = useCore<ChangelogPage>(ROUTES.changelog);
  const at = useNow(60_000);
  const [log, setLog] = useState(false);
  const gaps = gapsEntry.result?.data.gaps ?? [];
  return (
    <Loaded entry={entry} reload={entry.reload} what="upgrades">
      {(d) => {
        const items = upgradeItems(d, changes.result?.data.changes ?? [], gaps, at);
        const current = items.find((i) => i.id === selected) ?? items[0];
        const shut = selfChangeNote(d);
        return (
          <div className="two-col">
            <section className="col-list" aria-label="Upgrades">
              {shut ? <p className="small tone-held">{shut}</p> : null}
              {items.length === 0 ? (
                <Empty>
                  Nothing in progress. When I can't do something you ask often, I offer to learn it here.
                </Empty>
              ) : (
                <ul className="pick-list tall">
                  {items.map((i) => (
                    <li key={i.id}>
                      <a
                        className={`pick two-line ${current?.id === i.id ? "on" : ""}`}
                        href={jarvisHref("upgrades", i.id)}
                        aria-current={current?.id === i.id ? "true" : undefined}
                      >
                        <span className="pick-title">{i.name}</span>
                        <span className="small dim">{i.word.word}</span>
                        <Icon name={i.word.icon} size={16} className={`pick-icon tone-${i.word.tone}`} />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="link-btn" onClick={() => setLog(true)}>
                What changed recently
              </button>
            </section>
            <div className="col-detail">{current ? <UpgradeDetail item={current} gaps={gaps} /> : null}</div>
            {log ? <ChangeLog onClose={() => setLog(false)} /> : null}
          </div>
        );
      }}
    </Loaded>
  );
}

type Running = PluginsPage["running"][number];

export function skillStatus(p: Pick<Running, "status" | "upgradeWaiting">): {
  word: string;
  tone: Word["tone"];
} {
  if (p.status === "quarantined") return { word: "Paused: it misbehaved", tone: "bad" };
  if (p.upgradeWaiting) return { word: "Upgrade ready for your yes", tone: "held" };
  if (p.status === "trial") return { word: "On trial", tone: "info" };
  if (p.status === "active") return { word: "Working", tone: "ok" };
  return { word: p.status.replace(/_/g, " "), tone: "muted" };
}

/** A tool name as words: `timer_set` → "Timer set". */
function toolWords(t: string): string {
  return title(t.replace(/^[a-z]+\./, "").replace(/_/g, " "));
}

/** What a gap needs, as one action. */
function gapAction(g: Gap): string {
  if (g.missing === "entity_not_exposed") return "Expose it in Home Assistant";
  if (g.missing === "fact_or_alias") return "Tell me what it is";
  return g.offer ? "Ask Jarvis to learn it" : "Ask Jarvis about it";
}

function Skills({ selected }: { selected: string | null }) {
  const entry = useCore<PluginsPage>(ROUTES.plugins);
  const catalog = useCore<Catalog>(ROUTES.catalog);
  const gapsEntry = useCore<{ gaps: Gap[] }>(ROUTES.gaps);
  const [note, setNote] = useState<string | null>(null);
  const gaps = (gapsEntry.result?.data.gaps ?? []).filter((g) => !g.offer && g.latest);
  const names = new Map((catalog.result?.data.plugins ?? []).map((c) => [c.plugin, c.title]));
  const nameOf = (plugin: string) => names.get(plugin) ?? title(plugin.replace(/[-_]/g, " "));
  return (
    <Loaded entry={entry} reload={entry.reload} what="skills">
      {(d) => {
        const current = d.running.find((p) => p.plugin === selected);
        const fresh = d.waiting.filter((w) => w.kind === "new");
        return (
          <>
            <ul className="skill-grid">
              {d.running.map((p) => {
                const st = skillStatus(p);
                return (
                  <li key={p.plugin} className={`skill ${p.status === "quarantined" ? "bad" : ""}`}>
                    <a
                      className="skill-main"
                      href={jarvisHref("skills", p.plugin)}
                      aria-label={`${nameOf(p.plugin)}: details`}
                    >
                      <b>{nameOf(p.plugin)}</b>
                      <span className={`small tone-${st.tone}`}>{st.word}</span>
                    </a>
                    {p.status === "quarantined" ? (
                      <button
                        type="button"
                        className="btn small-btn"
                        onClick={() => {
                          void ask(`The ${nameOf(p.plugin)} plugin was paused. Can you fix it?`);
                          navigate("/home");
                        }}
                      >
                        Ask Jarvis to fix it
                      </button>
                    ) : null}
                  </li>
                );
              })}
              {fresh.map((w) => (
                <li key={w.approvalId} className="skill">
                  <button
                    type="button"
                    className="skill-main"
                    onClick={() => void openPage(HOUSE_PAGES.approval(w.approvalId), setNote)}
                  >
                    <b>{nameOf(w.plugin)}</b>
                    <span className="small tone-held">New, waiting for your yes</span>
                  </button>
                </li>
              ))}
            </ul>
            {note ? <p className="small tone-bad">{note}</p> : null}
            {d.running.length === 0 && fresh.length === 0 ? (
              <Empty>No skills are installed yet.</Empty>
            ) : null}
            {gaps.length > 0 ? (
              <section className="cant" aria-labelledby="cant-h">
                <h2 id="cant-h" className="cap dim">
                  Things I can't do yet
                </h2>
                <ul className="quiet-list">
                  {gaps.map((g) => (
                    <li key={g.key}>
                      “{g.latest}”{" "}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          void ask(`About "${g.latest}": what would it take?`);
                          navigate("/home");
                        }}
                      >
                        {gapAction(g)}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {current ? (
              <Drawer
                label={nameOf(current.plugin)}
                head={<h2>{nameOf(current.plugin)}</h2>}
                onClose={() => navigate(jarvisHref("skills"))}
              >
                <p className={`tone-${skillStatus(current).tone}`}>{skillStatus(current).word}</p>
                {current.upgradeWaiting ? (
                  <div className="decision-actions">
                    <button
                      type="button"
                      className="btn pri"
                      onClick={() =>
                        void openPage(HOUSE_PAGES.approval(current.upgradeWaiting?.approvalId ?? ""), setNote)
                      }
                    >
                      Approve the upgrade on the house's page…
                    </button>
                  </div>
                ) : null}
                {current.tools.length > 0 ? (
                  <>
                    <div className="cap dim">What it can do</div>
                    <ul className="quiet-list">
                      {current.tools.map((t) => (
                        <li key={t}>{toolWords(t)}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="small dim">It shows things on screens and asks me nothing.</p>
                )}
                <Disclosure label="Technical details">
                  <dl className="facts small">
                    <dt>Plugin</dt>
                    <dd className="mono">{current.plugin}</dd>
                    <dt>Commit</dt>
                    <dd className="mono">{current.commit.slice(0, 7)}</dd>
                    <dt>Screens</dt>
                    <dd>{current.screens ? "Yes" : "No"}</dd>
                    <dt>Tools</dt>
                    <dd className="mono">{current.tools.join(", ") || "none"}</dd>
                  </dl>
                </Disclosure>
              </Drawer>
            ) : null}
          </>
        );
      }}
    </Loaded>
  );
}

const FACT_KIND: Record<string, string> = {
  preference: "Likes",
  event: "Coming up",
  person: "People",
  routine: "Routine",
};

function FactList({ facts }: { facts: readonly MemoryFact[] }) {
  return (
    <ul className="quiet-list">
      {facts.map((f) => (
        <li key={f.id}>
          {f.text}
          <span className="small dim">
            {" "}
            · {FACT_KIND[f.kind] ?? title(f.kind.replace(/_/g, " "))} · since {dayMonth(Date.parse(f.learnt))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The signed-in person's own memory (`/api/v1/memory`: role, pending, active). */
function Memory() {
  const entry = useCore<MemoryPage>(ROUTES.memory);
  const [note, setNote] = useState<string | null>(null);
  return (
    <Loaded entry={entry} reload={entry.reload} what="what I remember">
      {(d) => (
        <div className="memory">
          {d.role === "guest" ? (
            <p className="small dim">Guest mode is on: I'm not learning anything new just now.</p>
          ) : null}
          {d.pending.length > 0 ? (
            <section aria-labelledby="mem-pending-h">
              <h2 id="mem-pending-h" className="cap tone-held">
                Waiting for your yes
              </h2>
              <FactList facts={d.pending} />
              <button
                type="button"
                className="btn"
                onClick={() => void openPage(HOUSE_PAGES.memory, setNote)}
              >
                Keep or forget on the house's page…
              </button>
              {note ? <p className="small tone-bad">{note}</p> : null}
            </section>
          ) : null}
          <section aria-labelledby="mem-active-h">
            <h2 id="mem-active-h" className="cap dim">
              What I remember about you
            </h2>
            {d.active.length === 0 ? (
              <Empty>I don't remember anything about you yet.</Empty>
            ) : (
              <FactList facts={d.active} />
            )}
          </section>
        </div>
      )}
    </Loaded>
  );
}

const NUMBER_WORD = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

const TAB_LABEL: Record<JarvisTab, string> = { upgrades: "Upgrades", skills: "Skills", memory: "Memory" };

/** "One upgrade is ready for you, sir, and one is on trial." */
export function jarvisLine(d: ProposalsPage | undefined, address: string | null): string {
  const sir = address ? `, ${address}` : "";
  if (!d) return `Reading what I'm working on${sir}…`;
  const note = selfChangeNote(d);
  if (note && d.proposals.length === 0) return note;
  const ready = d.proposals.filter(waitsOnOwner).length;
  const trial = d.proposals.filter((p) => p.state === "on_trial").length;
  const parts: string[] = [];
  const word = (n: number) => NUMBER_WORD[n] ?? String(n);
  if (ready)
    parts.push(`${ready === 1 ? "One upgrade is" : `${word(ready)} upgrades are`} ready for you${sir}`);
  if (trial) {
    const t = ready ? word(trial).toLowerCase() : word(trial);
    parts.push(
      `${t} ${trial === 1 ? (ready ? "is" : "upgrade is") : ready ? "are" : "upgrades are"} on trial`,
    );
  }
  if (parts.length === 0) return `Nothing waiting on you${sir}. I'm working as I am.`;
  return `${parts.join(", and ")}.`;
}

export function JarvisPage({ tab, selected }: { tab: JarvisTab; selected: string | null }) {
  const entry = useCore<ProposalsPage>(ROUTES.proposals);
  const address = useAddress();
  return (
    <div className="calm-page jarvis">
      <Headline title="Jarvis">{jarvisLine(entry.result?.data, address)}</Headline>
      <StaleNote entry={entry} />
      <div className="tabs" role="tablist" aria-label="Jarvis">
        {JARVIS_TABS.map((t) => (
          <a
            key={t}
            role="tab"
            href={jarvisHref(t)}
            aria-selected={tab === t}
            className={`tab ${tab === t ? "on" : ""}`}
          >
            {TAB_LABEL[t]}
          </a>
        ))}
      </div>
      <div role="tabpanel" aria-label={TAB_LABEL[tab]} className="tabpanel">
        {tab === "upgrades" ? <Upgrades selected={selected} /> : null}
        {tab === "skills" ? <Skills selected={selected} /> : null}
        {tab === "memory" ? <Memory /> : null}
      </div>
    </div>
  );
}
