// Jarvis (calm board "Jarvis: upgrades, skills, memory"): what Jarvis is changing about himself,
// what he can do, and what he remembers, as three tabs. Each tab shows a short list and one
// selected thing; gate checks, permissions and files sit behind "Technical details". Installing an
// upgrade is decided on the house's approval page, like every other approval.

import { useState } from "react";
import { countdown, dayMonth } from "../clock";
import { ask } from "../components/Conversation";
import { Disclosure, Drawer, Headline } from "../components/calm";
import { Icon, type IconName } from "../components/Icon";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { HOUSE_PAGES, ROUTES } from "../data/routes";
import type { ChangelogEntry, Gap, Plugin, PluginsPage, Proposal, ProposalsPage } from "../data/types";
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

export interface Word {
  word: string;
  tone: "held" | "info" | "ok" | "bad" | "muted";
  icon: IconName;
}

export function stateWord(p: Pick<Proposal, "state" | "trial" | "expiresAt">, at: number): Word {
  switch (p.state) {
    case "awaiting_approval":
    case "awaiting_plan_approval":
      return { word: "Ready for your yes", tone: "held", icon: "hourglass" };
    case "on_trial": {
      const ends = p.trial?.endsAt ?? p.expiresAt;
      const days = ends ? Math.max(0, Math.ceil((Date.parse(ends) - at) / 86_400_000)) : null;
      return {
        word: days === null ? "On trial" : `On trial, ${days} days left`,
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
      return { word: "Being built", tone: "info", icon: "refresh" };
    default:
      return { word: p.state.replace(/_/g, " "), tone: "muted", icon: "ring" };
  }
}

function title(s: string): string {
  return s ? (s[0]?.toUpperCase() ?? "") + s.slice(1) : s;
}

/** One line in the Upgrades list: a proposal, an idea Jarvis could build, or something undone. */
interface Item {
  id: string;
  name: string;
  word: Word;
  proposal?: Proposal;
  gap?: Gap;
  undone?: ChangelogEntry;
}

export function upgradeItems(d: ProposalsPage, gaps: readonly Gap[], at: number): Item[] {
  const items: Item[] = d.proposals.map((p) => ({
    id: p.id,
    name: title(p.title),
    word: stateWord(p, at),
    proposal: p,
  }));
  const taken = new Set(d.proposals.map((p) => p.origin?.groupKey));
  for (const g of gaps) {
    if (taken.has(g.key) || g.offer) continue;
    items.push({
      id: g.key,
      name: title(g.key.split(":")[1] ?? g.key),
      word: { word: "Idea", tone: "muted", icon: "ring" },
      gap: g,
    });
  }
  for (const c of d.changelog) {
    if (c.outcome !== "reverted") continue;
    items.push({
      id: `undone-${c.proposal ?? c.title}`,
      name: title(c.title),
      word: { word: `Undone, ${dayMonth(Date.parse(c.at))}`, tone: "bad", icon: "undo" },
      undone: c,
    });
  }
  return items;
}

function Progress({ state }: { state: string }) {
  const at = stepOf(state);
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

function noticed(p: Proposal, gaps: readonly Gap[], address: string | null): string {
  const sir = address ? `, ${address}` : "";
  const g = gaps.find((x) => x.key === p.origin?.groupKey);
  if (g?.firstMs)
    return `You've asked me about ${p.title} ${g.count} times since ${dayMonth(g.firstMs)}${sir}.`;
  if (p.origin?.kind === "gap") return `You asked for this and I couldn't do it${sir}.`;
  return `You asked me for this${sir}.`;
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
          {item.name} <span className={`small tone-${item.word.tone}`}>{item.word.word}</span>
        </h2>
        {c ? <p>{c.note ?? "I undid this change; everything is as it was before it."}</p> : null}
        {g ? (
          <>
            <div className="cap dim">What I noticed</div>
            <p className="voice">“{g.latest}”</p>
            <p className="small dim">
              Asked {g.count} {g.count === 1 ? "time" : "times"}. I'll offer to learn it if it keeps coming
              up.
            </p>
          </>
        ) : null}
      </section>
    );
  }
  const g = p.gateReport;
  const checks = g?.checks ?? [];
  const ran = checks.filter((c) => c.result !== "not_run");
  const passed = ran.filter((c) => c.result === "pass").length;
  const approval = (p.approvalIds ?? [])
    .map((x) => x.split("(")[0]?.trim() ?? "")
    .filter((x) => x.startsWith("apr_") && !x.includes(" "))
    .pop();
  const waiting = p.state.startsWith("awaiting");
  const net =
    (p.plan?.permissions?.net as { host: string; port: number; methods?: string[] }[] | undefined) ?? [];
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
      <p className="voice">{noticed(p, gaps, address)}</p>
      {p.plan?.summary ? (
        <>
          <div className="cap dim">What I'd change</div>
          <p>{p.plan.summary}</p>
        </>
      ) : null}
      {ran.length > 0 ? (
        <p className={passed === ran.length ? "tone-ok" : "tone-bad"}>
          <Icon name={passed === ran.length ? "check" : "cross"} size={14} stroke={2.4} />{" "}
          {passed === ran.length
            ? `Tested: all ${ran.length} checks passed${g?.golden?.regressed.length === 0 ? ", nothing got worse" : ""}.`
            : `Tested: ${ran.length - passed} of ${ran.length} checks failed.`}
        </p>
      ) : null}
      {p.trial ? (
        <p>
          On trial: {p.trial.relevantTurns ?? 0} turns used it so far
          {p.trial.endsAt ? `; it ends ${dayMonth(Date.parse(p.trial.endsAt))}` : ""}.
        </p>
      ) : null}
      {waiting ? (
        <div className="decision-actions">
          <button
            type="button"
            className="btn pri"
            onClick={async () => {
              try {
                await shell.openHousePage(approval ? HOUSE_PAGES.approval(approval) : HOUSE_PAGES.approvals);
                setNote(null);
              } catch (e) {
                setNote(errorText(e));
              }
            }}
          >
            Approve on the house's page…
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
              {p.id} · tier {p.tier ?? "?"}
              {p.attempt ? ` · attempt ${p.attempt}` : ""}
            </dd>
            <dt>Changes</dt>
            <dd className="mono">
              {p.subject?.kind} {p.subject?.name}
              {p.diffStat ? ` · ${p.diffStat.files} files, +${p.diffStat.insertions}` : ""}
            </dd>
            {ran.length > 0 ? (
              <>
                <dt>Gate</dt>
                <dd className="mono">
                  {passed}/{ran.length} passed
                  {g?.golden ? ` · golden ${g.golden.passedBefore}→${g.golden.passedAfter}` : ""}
                  {g?.evalCostUsd !== undefined ? ` · $${g.evalCostUsd.toFixed(2)} to test` : ""}
                </dd>
              </>
            ) : null}
            {g?.budgets?.firstSpeakableDeltaPct !== undefined ? (
              <>
                <dt>Budgets</dt>
                <dd className="mono">
                  first word +{g.budgets.firstSpeakableDeltaPct}% · cost +{g.budgets.costDeltaPct ?? 0}%
                </dd>
              </>
            ) : null}
            {net.length > 0 ? (
              <>
                <dt>Network</dt>
                <dd className="mono">
                  {net.map((n) => `${(n.methods ?? ["GET"]).join(",")} ${n.host}:${n.port}`).join("; ")}
                </dd>
              </>
            ) : null}
            {g?.attemptHistory ? (
              <>
                <dt>Earlier</dt>
                <dd>{g.attemptHistory}</dd>
              </>
            ) : null}
          </dl>
        </Disclosure>
      </div>
    </section>
  );
}

function Upgrades({ selected }: { selected: string | null }) {
  const entry = useCore<ProposalsPage>(ROUTES.proposals);
  const gapsEntry = useCore<{ gaps: Gap[] }>(ROUTES.gaps);
  const at = useNow(60_000);
  const [log, setLog] = useState(false);
  const gaps = gapsEntry.result?.data.gaps ?? [];
  return (
    <Loaded entry={entry} reload={entry.reload} what="upgrades">
      {(d) => {
        const items = upgradeItems(d, gaps, at);
        const current = items.find((i) => i.id === selected) ?? items[0];
        return (
          <div className="two-col">
            <section className="col-list" aria-label="Upgrades">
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
            {log ? (
              <Drawer
                label="What changed recently"
                head={<h2>What changed recently</h2>}
                onClose={() => setLog(false)}
              >
                <ul className="quiet-list">
                  {[...d.changelog]
                    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
                    .map((c) => (
                      <li key={`${c.at}-${c.title}`}>
                        <span className="mono small dim">{dayMonth(Date.parse(c.at))}</span> {title(c.title)}:{" "}
                        {stateWord({ state: c.outcome }, at).word.toLowerCase()}.
                      </li>
                    ))}
                </ul>
              </Drawer>
            ) : null}
          </div>
        );
      }}
    </Loaded>
  );
}

export function skillStatus(p: Plugin): { word: string; tone: Word["tone"] } {
  switch (p.status) {
    case "active":
      return { word: "Working", tone: "ok" };
    case "trial":
      return { word: "On trial", tone: "info" };
    case "quarantined":
      return { word: "Paused: it misbehaved", tone: "bad" };
    case "revoked":
      return { word: "Removed", tone: "muted" };
    default:
      return { word: p.status, tone: "muted" };
  }
}

function skillName(p: Plugin): string {
  return title(p.name.replace(/-/g, " "));
}

/** What a gap needs, as one action. */
function gapAction(g: Gap): string {
  if (g.missing === "entity_not_exposed") return "Expose it in Home Assistant";
  if (g.missing === "fact_or_alias") return "Tell me what it is";
  return g.offer ? "Ask Jarvis to learn it" : "Ask Jarvis about it";
}

function Skills({ selected }: { selected: string | null }) {
  const entry = useCore<PluginsPage>(ROUTES.plugins);
  const gapsEntry = useCore<{ gaps: Gap[] }>(ROUTES.gaps);
  const gaps = (gapsEntry.result?.data.gaps ?? []).filter((g) => !g.offer);
  return (
    <Loaded entry={entry} reload={entry.reload} what="skills">
      {(d) => {
        const current = d.plugins.find((p) => p.name === selected);
        return (
          <>
            <ul className="skill-grid">
              {d.plugins.map((p) => {
                const st = skillStatus(p);
                return (
                  <li key={p.name} className={`skill ${p.status === "quarantined" ? "bad" : ""}`}>
                    <a
                      className="skill-main"
                      href={jarvisHref("skills", p.name)}
                      aria-label={`${skillName(p)}: details`}
                    >
                      <b>{skillName(p)}</b>
                      <span className={`small tone-${st.tone}`}>{st.word}</span>
                    </a>
                    {p.status === "quarantined" ? (
                      <button
                        type="button"
                        className="btn small-btn"
                        onClick={() => {
                          void ask(`The ${p.name} plugin was paused. Can you fix it?`);
                          navigate("/home");
                        }}
                      >
                        Ask Jarvis to fix it
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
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
                label={skillName(current)}
                head={<h2>{skillName(current)}</h2>}
                onClose={() => navigate(jarvisHref("skills"))}
              >
                <p className={`tone-${skillStatus(current).tone}`}>{skillStatus(current).word}</p>
                {current.lastEvent?.why ? <p>{title(current.lastEvent.why)}.</p> : null}
                {(current.tools ?? []).length > 0 ? (
                  <>
                    <div className="cap dim">What it can do</div>
                    <ul className="quiet-list">
                      {(current.tools ?? []).map((t) => (
                        <li key={t.name}>{t.effect ?? t.name.replace(/_/g, " ")}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {current.usage7d ? (
                  <p className="small dim">
                    Used {current.usage7d.calls ?? 0} times this week
                    {current.usage7d.errors ? `, ${current.usage7d.errors} went wrong` : ""}.
                  </p>
                ) : null}
                <Disclosure label="Technical details">
                  <dl className="facts small">
                    <dt>Kind</dt>
                    <dd>{current.kind}</dd>
                    <dt>Version</dt>
                    <dd className="mono">
                      {current.version}
                      {current.commit ? ` · ${current.commit.slice(0, 7)}` : ""}
                    </dd>
                    {current.host ? (
                      <>
                        <dt>Host</dt>
                        <dd className="mono">{current.host}</dd>
                      </>
                    ) : null}
                    {current.usage7d?.p50Ms ? (
                      <>
                        <dt>Typical call</dt>
                        <dd className="mono">{current.usage7d.p50Ms} ms</dd>
                      </>
                    ) : null}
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

interface MemoryFact {
  id: string;
  text: string;
  source_kind?: string;
  recorded_at?: string;
}

function Memory() {
  const entry = useCore<{ facts?: MemoryFact[] }>(ROUTES.memory);
  return (
    <Loaded entry={entry} reload={entry.reload} what="what I remember">
      {(d) =>
        (d.facts ?? []).length === 0 ? (
          <Empty>I don't remember anything about you yet.</Empty>
        ) : (
          <ul className="quiet-list">
            {(d.facts ?? []).map((f) => (
              <li key={f.id}>
                {f.text}
                {f.recorded_at ? (
                  <span className="small dim"> · since {dayMonth(Date.parse(f.recorded_at))}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )
      }
    </Loaded>
  );
}

const TAB_LABEL: Record<JarvisTab, string> = { upgrades: "Upgrades", skills: "Skills", memory: "Memory" };

/** "One upgrade is ready for you, sir, and one is on trial." */
export function jarvisLine(d: ProposalsPage | undefined, address: string | null): string {
  const sir = address ? `, ${address}` : "";
  if (!d) return `Reading what I'm working on${sir}…`;
  const ready = d.proposals.filter((p) => p.state.startsWith("awaiting")).length;
  const trial = d.proposals.filter((p) => p.state === "on_trial").length;
  const parts: string[] = [];
  if (ready) parts.push(`${ready === 1 ? "One upgrade is" : `${ready} upgrades are`} ready for you${sir}`);
  if (trial) parts.push(`${trial === 1 ? "one is" : `${trial} are`} on trial`);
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
