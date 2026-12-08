// Needs you (calm board "Needs you: one decision at a time"): a short queue on the left, the one
// selected item on the right with what it does and why it asks, one primary action, and the
// technical detail closed. Decisions happen only on the house's own page: this app never approves
// or declines anything itself.

import { useState } from "react";
import { countdown, dayMonth, hhmm } from "../clock";
import { Disclosure, Headline } from "../components/calm";
import { Icon } from "../components/Icon";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { HOUSE_PAGES, ROUTES } from "../data/routes";
import type { Approval, ApprovalsPage as Page } from "../data/types";
import { useCore } from "../data/useCore";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import {
  decided,
  KIND_WORD,
  pendingNow,
  riskLines,
  SEVERITY_WORD,
  severityOf,
  whoAsked,
} from "../state/approvals";
import { useAddress, useNow } from "../state/hooks";
import { href } from "../state/route";

/** Open the approval on the house's own page. */
export async function openApproval(id: string): Promise<string | null> {
  try {
    await shell.openHousePage(HOUSE_PAGES.approval(id));
    return null;
  } catch (e) {
    return errorText(e);
  }
}

const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** "Three things need you, sir. The alarm is the most urgent." */
export function needsLine(pending: readonly Approval[], address: string | null): string {
  const sir = address ? `, ${address}` : "";
  if (pending.length === 0) return `Nothing needs you${sir}.`;
  const first = pending[0];
  if (pending.length === 1 && first) return `One thing needs you${sir}: ${first.summary.toLowerCase()}.`;
  const n = NUMBER[pending.length] ?? String(pending.length);
  const urgent = [...pending].sort((x, y) => rank(severityOf(y)) - rank(severityOf(x)))[0];
  return `${n} things need you${sir}. ${urgent ? `${urgent.summary} is the most urgent.` : ""}`.trim();
}

function rank(s: string): number {
  return { low: 0, self: 1, medium: 1, high: 2, critical: 3 }[s] ?? 0;
}

const OUTCOME_WORD: Record<string, string> = {
  approved: "Approved",
  declined: "Declined",
  expired: "Expired",
};

function Selected({ a, at }: { a: Approval; at: number }) {
  const [note, setNote] = useState<string | null>(null);
  const sev = severityOf(a);
  const pending = a.state === "pending" && Date.parse(a.expiresAt) > at;
  const left = Date.parse(a.expiresAt) - at;
  const risks = riskLines(a);
  const turnId = a.requestedBy?.turnId;
  const first = risks[0];
  return (
    <article className={`decision brackets sev-${sev}`} aria-labelledby="decision-title">
      <div className={`cap sev-text-${sev}`}>
        <span className={`sev-glyph sev-${sev}`} aria-hidden="true" /> {SEVERITY_WORD[sev]}
      </div>
      <h2 id="decision-title" className="decision-title">
        {a.summary}
      </h2>
      {first?.detail ? <p className="decision-effect">{first.detail}</p> : null}
      {risks.length > 1 ? (
        <ul className="decision-risks">
          {risks.slice(1).map((r) => (
            <li key={r.id}>
              <span className={`sev-glyph sev-${r.severity ?? "medium"}`} aria-hidden="true" />
              {r.title ?? r.id.replace(/_/g, " ")}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="decision-facts">
        <div>
          <div className="cap dim">Who asked</div>
          <p>
            {whoAsked(a)}, at {hhmm(Date.parse(a.createdAt))}.
          </p>
        </div>
        <div className="right">
          <div className="cap dim">{pending ? "Time left" : "Outcome"}</div>
          {pending ? (
            <div className={`big-num mono ${left < 30_000 ? "tone-bad" : ""}`} role="timer">
              {countdown(left)}
            </div>
          ) : (
            <p>{OUTCOME_WORD[a.state === "pending" ? "expired" : a.state] ?? a.state}</p>
          )}
        </div>
      </div>
      {pending ? (
        <div className="decision-actions">
          <button
            type="button"
            className="btn pri"
            onClick={async () => {
              setNote("Opening the house's page…");
              setNote(await openApproval(a.id));
            }}
          >
            <Icon name="house" size={16} />
            Review on the house's page…
          </button>
          <p className="small dim">
            {note ??
              (a.wantsCode
                ? "Opens the house's page, signed in as you. The code is typed there, never said aloud."
                : "Opens the house's page, signed in as you. Approve or decline there.")}
          </p>
        </div>
      ) : null}
      <div className="decision-tech">
        <Disclosure label="Technical details">
          <dl className="facts small">
            <dt>Kind</dt>
            <dd>{KIND_WORD[a.kind] ?? a.kind}</dd>
            <dt>Id</dt>
            <dd className="mono">{a.id}</dd>
            {a.subject?.action ? (
              <>
                <dt>Calls</dt>
                <dd className="mono">
                  {a.subject.action.domain}.{a.subject.action.service} ·{" "}
                  {(a.subject.action.entity_ids ?? []).join(", ")}
                </dd>
              </>
            ) : null}
            <dt>Risks</dt>
            <dd className="mono">{risks.map((r) => r.id).join(", ")}</dd>
            <dt>Window</dt>
            <dd className="mono">
              {hhmm(Date.parse(a.createdAt))} to {hhmm(Date.parse(a.expiresAt))}
            </dd>
          </dl>
          {turnId ? (
            <a className="link small" href={href("activity", turnId)}>
              The turn that asked, in Activity
            </a>
          ) : null}
        </Disclosure>
      </div>
    </article>
  );
}

export function ApprovalsPage({ selected }: { selected: string | null }) {
  const entry = useCore<Page>(ROUTES.approvals);
  const at = useNow(1000);
  const address = useAddress();
  const [history, setHistory] = useState(false);
  const all = entry.result?.data.approvals ?? [];
  const pending = pendingNow(all, at);
  const done = decided(all, at).filter((a) => at - Date.parse(a.decidedAt ?? a.expiresAt) < 7 * 86_400_000);
  const current = all.find((a) => a.id === selected) ?? pending[0];

  return (
    <div className="calm-page needs">
      <Headline title="Needs you">{needsLine(pending, address)}</Headline>
      <StaleNote entry={entry} />
      <Loaded entry={entry} reload={entry.reload} what="what needs you">
        {() => (
          <div className="two-col">
            <section aria-label="Waiting for you" className="col-list">
              {pending.length === 0 ? (
                <Empty>Nothing waiting. Jarvis asks here and on your phone.</Empty>
              ) : (
                <ul className="pick-list">
                  {pending.map((a) => {
                    const sev = severityOf(a);
                    const on = current?.id === a.id;
                    return (
                      <li key={a.id}>
                        <a
                          className={`pick ${on ? "on" : ""}`}
                          href={href("approvals", a.id)}
                          aria-current={on ? "true" : undefined}
                        >
                          <span className={`sev-glyph sev-${sev}`} aria-hidden="true" />
                          <span className="pick-title">{a.summary}</span>
                          <span className={`small sev-text-${sev}`}>{SEVERITY_WORD[sev]}</span>
                          <span className="mono small dim">{countdown(Date.parse(a.expiresAt) - at)}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
              {done.length > 0 ? (
                <div className="history">
                  <button
                    type="button"
                    className="link-btn"
                    aria-expanded={history}
                    onClick={() => setHistory(!history)}
                  >
                    {done.length} decided this week
                  </button>
                  {history ? (
                    <ul className="quiet-list small">
                      {done.map((a) => (
                        <li key={a.id}>
                          <a href={href("approvals", a.id)}>{a.summary}</a>
                          <span className="dim">
                            {" "}
                            · {OUTCOME_WORD[a.state] ?? a.state} ·{" "}
                            {dayMonth(Date.parse(a.decidedAt ?? a.expiresAt))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </section>
            <section aria-label="Selected item" className="col-detail">
              {current ? (
                <Selected a={current} at={at} />
              ) : (
                <Empty>Nothing to review. Enjoy the evening.</Empty>
              )}
            </section>
          </div>
        )}
      </Loaded>
    </div>
  );
}
