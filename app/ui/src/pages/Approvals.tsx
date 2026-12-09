// Needs you (calm board "Needs you: one decision at a time"): a short queue on the left, the one
// selected item on the right with what it does and why it asks, one primary action, and the
// technical detail closed. Decisions happen only on the house's own page: this app never approves
// or declines anything itself.

import { useState } from "react";
import { countdown, dayMonth, hhmm } from "../clock";
import { Disclosure, Headline } from "../components/calm";
import { Icon } from "../components/Icon";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { approvalRoute, HOUSE_PAGES, ROUTES } from "../data/routes";
import type { ApprovalDetail, ApprovalRow, ApprovalsPage as Page } from "../data/types";
import { useCore } from "../data/useCore";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import {
  bySeverity,
  decided,
  KIND_WORD,
  leftMs,
  pendingNow,
  SEVERITY_SHORT,
  SEVERITY_WORD,
  severityOf,
  subjectOf,
  titleOf,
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

/** "1:47", or "22 h" once it is more than an hour. */
function shortLeft(ms: number): string {
  return ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h` : countdown(ms);
}

const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** "Three things need you, sir. The alarm is the most urgent." */
export function needsLine(pending: readonly ApprovalRow[], address: string | null): string {
  const sir = address ? `, ${address}` : "";
  if (pending.length === 0) return `Nothing needs you${sir}.`;
  const first = pending[0];
  if (pending.length === 1 && first) return `One thing needs you${sir}: ${titleOf(first)}.`;
  const n = NUMBER[pending.length] ?? String(pending.length);
  const urgent = bySeverity(pending)[0];
  if (!urgent) return `${n} things need you${sir}.`;
  const what = subjectOf(urgent);
  return `${n} things need you${sir}. ${what[0]?.toUpperCase() ?? ""}${what.slice(1)} is the most urgent.`;
}

const OUTCOME_WORD: Record<string, string> = {
  approved: "Approved",
  declined: "Declined",
  expired: "Expired",
};

function Selected({ a, at }: { a: ApprovalRow; at: number }) {
  const [note, setNote] = useState<string | null>(null);
  const entry = useCore<ApprovalDetail>(approvalRoute(a.id));
  const d = entry.result?.data;
  const sev = severityOf(a);
  const left = leftMs(a, at);
  const pending = a.state === "pending" && left > 0;
  const risks = d?.risks ?? [];
  const first = risks[0];
  return (
    <article className={`decision brackets sev-${sev}`} aria-labelledby="decision-title">
      <div className={`cap sev-text-${sev}`}>
        <span className={`sev-glyph sev-${sev}`} aria-hidden="true" /> {SEVERITY_WORD[sev]}
      </div>
      <h2 id="decision-title" className="decision-title">
        {titleOf(a)}
      </h2>
      {first ? (
        <p className="decision-effect">{first.detail || first.title}</p>
      ) : a.riskTitle ? (
        <p className="decision-effect">{a.riskTitle}</p>
      ) : null}
      {risks.length > 1 ? (
        <ul className="decision-risks">
          {risks.slice(1).map((r) => (
            <li key={r.title}>
              <span className={`sev-glyph sev-${sev}`} aria-hidden="true" />
              {r.title}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="decision-facts">
        <div>
          <div className="cap dim">Who asked</div>
          <p>
            {d ? whoAsked(d) : "Jarvis"}, at {hhmm(Date.parse(a.createdAt))}.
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
              (d && !d.mayDecide
                ? "Opens the house's page. Someone else decides this one; you can see where it stands."
                : d?.wantsCode
                  ? "Opens the house's page, signed in as you. The code is typed there, never said aloud."
                  : "Opens the house's page, signed in as you. Approve or decline there.")}
          </p>
        </div>
      ) : null}
      <div className="decision-tech">
        <Disclosure label="Technical details">
          <dl className="facts small">
            <dt>Kind</dt>
            <dd>{a.kind ? (KIND_WORD[a.kind] ?? a.kind) : "Protected action"}</dd>
            <dt>Id</dt>
            <dd className="mono">{a.id}</dd>
            <dt>Asks to</dt>
            <dd className="mono">
              {a.verb}
              {a.targets.length > 0 ? ` · ${a.targets.join(", ")}` : ""}
            </dd>
            {risks.length > 0 ? (
              <>
                <dt>Risks</dt>
                <dd>{risks.map((r) => r.title).join("; ")}</dd>
              </>
            ) : null}
            <dt>Window</dt>
            <dd className="mono">
              {hhmm(Date.parse(a.createdAt))} to {a.expiresAt ? hhmm(Date.parse(a.expiresAt)) : "–"}
            </dd>
          </dl>
          {d?.turnId ? (
            <a className="link small" href={href("activity", d.turnId)}>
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
  const done = decided(all, at).filter((a) => at - Date.parse(a.createdAt) < 7 * 86_400_000);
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
                          <span className="pick-title">{titleOf(a)}</span>
                          <span className={`small sev-text-${sev}`}>{SEVERITY_SHORT[sev]}</span>
                          <span className="mono small dim">{shortLeft(leftMs(a, at))}</span>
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
                          <a href={href("approvals", a.id)}>{titleOf(a)}</a>
                          <span className="dim">
                            {" "}
                            · {OUTCOME_WORD[a.state] ?? a.state} · {dayMonth(Date.parse(a.createdAt))}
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
