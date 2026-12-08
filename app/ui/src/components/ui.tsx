// Small shared pieces: section labels, chips, status words (always glyph + word), risk badges,
// the "stale since" note and the error panel with its one way forward.

import type { ReactNode } from "react";
import { hhmm } from "../clock";
import { type CoreError, describeCoreError } from "../data/adapter";
import type { Entry } from "../data/cache";
import { SEVERITY_WORD, type Severity } from "../state/approvals";
import { Icon, type IconName } from "./Icon";

export function Cap({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`cap ${className}`}>{children}</div>;
}

/** A section heading with the tick-rule start cap. */
export function Section({
  title,
  aside,
  children,
  className = "",
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`section ${className}`}>
      <div className="section-head">
        <h3 className="cap tick">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export type Tone = "ok" | "warn" | "bad" | "held" | "info" | "muted";

const TONE_ICON: Record<Tone, IconName> = {
  ok: "check",
  warn: "tri",
  bad: "cross",
  held: "hourglass",
  info: "info",
  muted: "dot",
};

/** A status in glyph and word, never colour alone. */
export function StatusWord({ tone, children, icon }: { tone: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`status-word tone-${tone}`}>
      <Icon name={icon ?? TONE_ICON[tone]} size={13} stroke={2.2} />
      {children}
    </span>
  );
}

export function Chip({
  children,
  className = "",
  mono,
}: {
  children: ReactNode;
  className?: string;
  mono?: boolean;
}) {
  return <span className={`chip ${mono ? "mono" : ""} ${className}`}>{children}</span>;
}

const SEV_ICON: Record<Severity, IconName> = {
  low: "ring",
  medium: "tri",
  high: "diamond",
  critical: "octagon",
  self: "up",
};

export function RiskBadge({ severity, children }: { severity: Severity; children?: ReactNode }) {
  return (
    <span className={`risk risk-${severity}`}>
      <Icon name={SEV_ICON[severity]} size={13} stroke={2} />
      {children ?? SEVERITY_WORD[severity]}
    </span>
  );
}

/** "Stale since 19:36": shown whenever the shell answered from its cache. */
export function StaleNote({ entry }: { entry: Entry<unknown> }) {
  if (!entry.result?.stale && !(entry.error && entry.result)) return null;
  const since = entry.result ? hhmm(entry.result.fetchedAtMs) : "";
  const reason = entry.result?.staleReason ?? entry.error?.code ?? null;
  const why = reason ? describeCoreError(reason).title : null;
  return (
    <span className="stale" role="status">
      <Icon name="clock" size={13} />
      {why ? `${why} · showing what I had at ${since}` : `Stale since ${since}`}
    </span>
  );
}

/** A core read that failed, with the one thing the person can do about it. */
export function CoreErrorPanel({ error, onRetry }: { error: CoreError; onRetry: () => void }) {
  const d = describeCoreError(error.code);
  // Not built yet is a calm state, not an error: no alarm, nothing to retry.
  if (error.code === "not_found") {
    return (
      <div className="not-yet" role="status">
        <b>{d.title}</b>
        <p className="dim">{d.detail}</p>
      </div>
    );
  }
  const calm = error.code === "not_allowed" || error.code === "route_refused";
  return (
    <div className="panel error-panel" role="alert">
      <StatusWord tone={calm ? "info" : "bad"}>{d.title}</StatusWord>
      <p>{d.detail}</p>
      {calm ? null : (
        <button type="button" className="btn" onClick={onRetry}>
          <Icon name="refresh" size={15} />
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * Draw a core read: the error panel when there is nothing to show, a quiet loading line while the
 * first answer comes, and the content (with its stale note) once there is data.
 */
export function Loaded<T>({
  entry,
  children,
  reload,
  what,
}: {
  entry: Entry<T>;
  reload: () => void;
  what: string;
  children: (data: T) => ReactNode;
}) {
  if (entry.result) return <>{children(entry.result.data)}</>;
  if (entry.error) return <CoreErrorPanel error={entry.error} onRetry={reload} />;
  return (
    <p className="loading" role="status">
      Reading {what} from the house…
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function money(microUsd: number | null | undefined, digits = 2): string {
  if (microUsd === null || microUsd === undefined) return "–";
  if (microUsd === 0) return "free";
  return `$${(microUsd / 1_000_000).toFixed(digits)}`;
}

export function seconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}
