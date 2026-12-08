// House & budget (calm board "House & budget"), reached from Home's footer: one line, the month's
// spend against the cap with its marks, health as five quiet words, a notice only when something
// wants the owner, and last night's checks in one sentence. Breakdowns, the ladder, eval splits and
// signals are behind disclosures.

import { useState } from "react";
import { hhmm } from "../clock";
import { Disclosure } from "../components/calm";
import { Icon } from "../components/Icon";
import { CoreErrorPanel, Loaded, money, StaleNote, seconds } from "../components/ui";
import { HOUSE_PAGES, ROUTES } from "../data/routes";
import type { Budget, Evals, Health } from "../data/types";
import { useCore } from "../data/useCore";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import { useAddress, useMode } from "../state/hooks";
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

function BudgetCard({ b }: { b: Budget }) {
  const pct = spentFraction(b);
  const fr = (b.rungFractions ?? [0.6, 0.8, 0.95, 1]).filter((f) => f < 1);
  const projected = b.projectedMonthEndUsd;
  const capUsd = b.capMicroUsd / 1_000_000;
  const onTrack = projected === undefined || projected < capUsd * (fr[0] ?? 0.6);
  const daily = b.daily ?? [];
  const max = Math.max(0.01, ...daily.map((d) => d.usd));
  const split = (rec: Record<string, number> | undefined) => Object.entries(rec ?? {});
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
        {projected !== undefined ? (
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
        aria-label={`${Math.round(pct * 100)}% of the monthly budget spent${projected !== undefined ? `; projected ${Math.round((projected / capUsd) * 100)}% by month end` : ""}. Marks at ${fr.map((f) => `${Math.round(f * 100)}%`).join(", ")}.`}
        title={`Marks at ${fr.map((f) => `${Math.round(f * 100)}%`).join(", ")}: where I start spending less.`}
      >
        {projected !== undefined ? (
          <span className="budget-proj" style={{ width: `${Math.min(100, (projected / capUsd) * 100)}%` }} />
        ) : null}
        <span className="budget-fill" style={{ width: `${Math.min(100, pct * 100)}%` }} />
        {fr.map((f) => (
          <span key={f} className="budget-mark" style={{ left: `${f * 100}%` }} />
        ))}
      </div>
      <div className="disc-row">
        <Disclosure label="What the marks mean">
          <ul className="quiet-list small">
            <li>At 60%, nightly checks run weekly. Answers unchanged.</li>
            <li>At 80%, answers start on the smaller model.</li>
            <li>At 95%, I answer locally only, until the 1st.</li>
          </ul>
        </Disclosure>
        <Disclosure label="Breakdown">
          <div className="breakdown">
            {daily.length > 0 ? (
              <div>
                <div className="small dim">Each day</div>
                <ol className="bars" aria-label="Spend per day">
                  {daily.map((d) => (
                    <li key={d.day} title={`${d.day}: $${d.usd.toFixed(2)}`}>
                      <span
                        className="bar"
                        style={{ height: `${Math.max(3, (d.usd / max) * 60)}px` }}
                        aria-hidden="true"
                      />
                      <span className="mono small dim">{d.day.slice(8)}</span>
                      <span className="visually-hidden">${d.usd.toFixed(2)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {[
              ["By work", b.byWork],
              ["By model", b.byModel],
            ].map(([label, rec]) => (
              <div key={label as string}>
                <div className="small dim">{label as string}</div>
                <dl className="facts small">
                  {split(rec as Record<string, number>).map(([k, v]) => (
                    <div key={k} className="fact-pair">
                      <dt>{k}</dt>
                      <dd className="mono">{money(v)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </Disclosure>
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
            <b>Safe mode on{h.safeModeSince ? ` since ${hhmm(Date.parse(h.safeModeSince))}` : ""}</b>
            <div className="small">
              {h.safeModeReason ? `After ${h.safeModeReason}. ` : ""}Only you can let me out.
            </div>
          </div>
          {who?.is_owner !== false ? (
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
  const r = e.run;
  if (!r) return null;
  const total = r.passed + r.failed;
  const failing = r.failing ?? [];
  return (
    <section aria-labelledby="quality-h" className="quality">
      <h2 id="quality-h" className="cap dim">
        Quality
      </h2>
      <p>
        Last night's checks: {r.passed} of {total} passed.
        {r.latency?.firstSpeakableP50Ms
          ? ` Replies took ${seconds(r.latency.firstSpeakableP50Ms).replace(/\.(\d)\d s$/, ".$1 s")} typically.`
          : ""}
      </p>
      <div className="disc-row">
        {failing.length > 0 ? (
          <Disclosure label={`See the ${failing.length} that failed`}>
            <ul className="quiet-list small">
              {failing.map((f) => (
                <li key={f.case_id}>
                  {f.critique && f.critique !== "(held out)"
                    ? f.critique
                    : "A held-out check (hidden on purpose)."}
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        <Disclosure label="Technical details">
          <dl className="facts small">
            <dt>Run</dt>
            <dd className="mono">
              {r.run_id} · {r.trigger ?? ""} {r.mode ?? ""}
            </dd>
            {Object.entries(r.bySplit ?? {}).map(([k, v]) => (
              <div key={k} className="fact-pair">
                <dt>{k}</dt>
                <dd className="mono">
                  {v.passed} passed · {v.failed} failed
                </dd>
              </div>
            ))}
            {r.judge_agreement !== undefined ? (
              <>
                <dt>Judge agrees</dt>
                <dd className="mono">{r.judge_agreement}</dd>
              </>
            ) : null}
            {r.latency ? (
              <>
                <dt>First speech</dt>
                <dd className="mono">
                  p50 {seconds(r.latency.firstSpeakableP50Ms)} · p95 {seconds(r.latency.firstSpeakableP95Ms)}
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
