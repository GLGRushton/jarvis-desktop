// House & budget (calm board "House & budget"), reached from Home's footer: one line, the month's
// spend against the cap with its marks, health as five quiet words, a notice only when something
// wants the owner, and last night's checks in one sentence. Breakdowns, the ladder, eval splits and
// signals are behind disclosures.

import { useState } from "react";
import { hhmm } from "../clock";
import { Disclosure } from "../components/calm";
import { Icon } from "../components/Icon";
import { CoreErrorPanel, Loaded, money, StaleNote } from "../components/ui";
import { HOUSE_PAGES, ROUTES } from "../data/routes";
import type { Budget, Evals, Health } from "../data/types";
import { useCore } from "../data/useCore";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import { useAddress, useMode, useNow } from "../state/hooks";
import { checks, notices, spentFraction, summary } from "../state/house";
import { href } from "../state/route";
import { useDesk } from "../state/runtime";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function monthName(ym: string): string {
  return MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;
}

/** The core's ladder: the fractions of the cap where rungs 1 to 3 start (budget/meter.ts). */
const MARKS = [0.6, 0.8, 0.95];

const LANE_WORD: Record<string, string> = {
  quick: "Answers",
  deep: "Deep work",
  local: "Local",
  ui: "Screens",
  eval: "Nightly checks",
  evals: "Nightly checks",
  none: "Other",
};

/** Straight-line month-end projection from the spend so far; undefined in the first day. */
export function projectUsd(b: Budget, now: number): number | undefined {
  const d = new Date(now);
  const day = d.getDate() - 1 + d.getHours() / 24;
  if (day < 1) return undefined;
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return (b.totalMicroUsd / 1_000_000 / day) * days;
}

function BudgetCard({ b }: { b: Budget }) {
  const at = useNow(60_000);
  const pct = spentFraction(b);
  const projected = projectUsd(b, at);
  const capUsd = b.capMicroUsd / 1_000_000;
  const onTrack = projected === undefined || projected < capUsd * (MARKS[0] ?? 0.6);
  const lanes = Object.entries(b.byLane).filter(([, v]) => v > 0);
  return (
    <section className="panel-flat budget" aria-labelledby="budget-h">
      <h2 id="budget-h" className="cap dim">
        Budget · {monthName(b.month)}
      </h2>
      <div className="budget-top">
        <p>
          <span className="hero-num mono">{money(b.totalMicroUsd)}</span>{" "}
          <span className="dim">of {money(b.capMicroUsd, 0)} this month</span>
        </p>
        {b.spendLimitHit ? (
          <p className="tone-bad">
            <Icon name="cross" size={14} stroke={2.2} /> The provider's spend limit was hit
          </p>
        ) : projected !== undefined ? (
          <p className={onTrack ? "tone-ok" : "tone-warn"}>
            <Icon name={onTrack ? "check" : "info"} size={14} stroke={2.2} />{" "}
            {onTrack ? "On track for about" : "Heading for about"}{" "}
            <span className="mono">${Math.round(projected)}</span>
          </p>
        ) : null}
      </div>
      <div
        className="budget-bar"
        role="img"
        aria-label={`${Math.round(pct * 100)}% of the monthly budget spent${projected !== undefined ? `; projected ${Math.round((projected / capUsd) * 100)}% by month end` : ""}. Marks at ${MARKS.map((f) => `${Math.round(f * 100)}%`).join(", ")}.`}
        title={`Marks at ${MARKS.map((f) => `${Math.round(f * 100)}%`).join(", ")}: where I start spending less.`}
      >
        {projected !== undefined ? (
          <span className="budget-proj" style={{ width: `${Math.min(100, (projected / capUsd) * 100)}%` }} />
        ) : null}
        <span className="budget-fill" style={{ width: `${Math.min(100, pct * 100)}%` }} />
        {MARKS.map((f) => (
          <span key={f} className="budget-mark" style={{ left: `${f * 100}%` }} />
        ))}
      </div>
      <div className="disc-row">
        <Disclosure label="What the marks mean">
          <ul className="quiet-list small">
            <li>At 60%, nightly checks run weekly. Answers unchanged.</li>
            <li>At 80%, answers start on the smaller model.</li>
            <li>At 95%, I answer locally only, until the 1st.</li>
            {b.next ? (
              <li>
                Next: {b.next.effect} in <span className="mono">{money(b.next.remainingMicroUsd)}</span>.
              </li>
            ) : null}
          </ul>
        </Disclosure>
        {lanes.length > 0 ? (
          <Disclosure label="Breakdown">
            <div className="breakdown">
              <div>
                <div className="small dim">By work</div>
                <dl className="facts small">
                  {lanes.map(([k, v]) => (
                    <div key={k} className="fact-pair">
                      <dt>{LANE_WORD[k] ?? k}</dt>
                      <dd className="mono">{money(v)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </Disclosure>
        ) : null}
      </div>
    </section>
  );
}

function HealthSection({ h }: { h: Health }) {
  const status = useDesk((s) => s.status);
  const { who } = useMode();
  const [note, setNote] = useState<string | null>(null);
  const list = checks(h, status === "connected");
  const n = notices(h);
  return (
    <section aria-labelledby="health-h" className="health">
      <h2 id="health-h" className="cap dim">
        Health
      </h2>
      <ul className="health-pills">
        {list.map((c) => (
          <li key={c.id} className={`health-pill ${c.ok ? "" : "bad"}`} title={c.detail}>
            <Icon name={c.ok ? "check" : "cross"} size={13} stroke={2.4} />
            {c.label}
            {c.ok ? null : <span className="visually-hidden">: {c.detail ?? "needs a look"}</span>}
          </li>
        ))}
      </ul>
      {h.safeMode ? (
        <div className="notice brackets" role="status">
          <Icon name="shield" size={20} />
          <div>
            <b>Safe mode on</b>
            <div className="small">I only answer locally and touch nothing. Only you can let me out.</div>
          </div>
          {who?.isOwner !== false ? (
            <button
              type="button"
              className="btn pri"
              onClick={async () => {
                try {
                  await shell.openHousePage(HOUSE_PAGES.health);
                  setNote(null);
                } catch (e) {
                  setNote(errorText(e));
                }
              }}
            >
              Open the house's page
            </button>
          ) : null}
        </div>
      ) : n[0] ? (
        <div className="notice brackets" role="status">
          <Icon name="tri" size={20} className="tone-warn" />
          <div>
            <b>
              <span className="tone-warn">Notice</span> · {n[0].title}
            </b>
            <div className="small">{n[0].detail}</div>
          </div>
          <span className="small dim">Fix it in Home Assistant</span>
        </div>
      ) : null}
      {note ? <p className="small tone-bad">{note}</p> : null}
    </section>
  );
}

function Quality({ e }: { e: Evals }) {
  const r = e.runs[0];
  if (!r) return null;
  const total = r.passed + r.failed;
  return (
    <section aria-labelledby="quality-h" className="quality">
      <h2 id="quality-h" className="cap dim">
        Quality
      </h2>
      <p>
        {r.trigger === "nightly" ? "Last night's checks" : `The last checks (${hhmm(r.atMs)})`}: {r.passed} of{" "}
        {total} passed.
        {r.notScored > 0 ? ` ${r.notScored} could not be scored.` : ""}
      </p>
      <div className="disc-row">
        <Disclosure label="Technical details">
          <dl className="facts small">
            <dt>Run</dt>
            <dd className="mono">
              {r.id} · {r.trigger} {r.mode}
            </dd>
            <dt>Core</dt>
            <dd className="mono">{r.coreVersion}</dd>
            <dt>Cost</dt>
            <dd className="mono">{money(r.costMicroUsd)}</dd>
            {e.runs.length > 1 ? (
              <>
                <dt>Before</dt>
                <dd className="mono">
                  {e.runs
                    .slice(1, 4)
                    .map((x) => `${x.passed}/${x.passed + x.failed}`)
                    .join(" · ")}
                </dd>
              </>
            ) : null}
          </dl>
        </Disclosure>
      </div>
    </section>
  );
}

export function HousePage() {
  const health = useCore<Health>(ROUTES.health);
  const budget = useCore<Budget>(ROUTES.budget);
  const evals = useCore<Evals>(ROUTES.evals);
  const status = useDesk((s) => s.status);
  const address = useAddress();
  const s = summary(health.result?.data, budget.result?.data, status === "connected", address);
  // When the core is down every read fails the same way: say it once, with one retry.
  const down = [health, budget, evals].every((e) => !e.result && e.error) ? health.error : undefined;
  const retryAll = () => {
    health.reload();
    budget.reload();
    evals.reload();
  };
  return (
    <div className="calm-page house">
      <a className="link small back" href={href("home")}>
        <Icon name="back" size={13} /> Home
      </a>
      <header className="calm-head">
        <h1 className="cap dim">House &amp; budget</h1>
        <p className="calm-line voice">{down ? "I can't read the house just now." : s.line}</p>
      </header>
      {down ? (
        <CoreErrorPanel error={down} onRetry={retryAll} />
      ) : (
        <>
          <StaleNote entry={health} />
          <Loaded entry={budget} reload={budget.reload} what="the budget">
            {(b) => <BudgetCard b={b} />}
          </Loaded>
          <Loaded entry={health} reload={health.reload} what="the house's health">
            {(h) => <HealthSection h={h} />}
          </Loaded>
          <Loaded entry={evals} reload={evals.reload} what="last night's checks">
            {(e) => <Quality e={e} />}
          </Loaded>
        </>
      )}
    </div>
  );
}
