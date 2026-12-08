// Approval logic the window needs: how serious, how long left, what waits on whom. The decision
// itself is never here: it happens on the house's own page (open_house_page).

import type { Approval, RiskLine } from "../data/types";

export type Severity = "low" | "medium" | "high" | "critical" | "self";

const RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const SELF_KINDS = new Set([
  "plugin-install",
  "permission-change",
  "behaviour-change",
  "core-proposal",
  "secret-entry",
]);

export const SEVERITY_WORD: Record<Severity, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  critical: "Critical risk",
  self: "Changes Jarvis",
};

export function riskLines(a: Approval): RiskLine[] {
  return a.risks.map((r) => (typeof r === "string" ? { id: r } : r));
}

export function severityOf(a: Approval): Severity {
  for (const s of [a.severity, a.ui_risk]) {
    if (s && s in RANK) return s as Severity;
  }
  if (SELF_KINDS.has(a.kind)) return "self";
  let best = -1;
  for (const r of riskLines(a)) best = Math.max(best, r.severity ? (RANK[r.severity] ?? -1) : -1);
  const found = Object.entries(RANK).find(([, v]) => v === best)?.[0];
  return (found as Severity | undefined) ?? "medium";
}

/** Pending, not yet expired by the clock, soonest expiry first. */
export function pendingNow(list: readonly Approval[], now: number): Approval[] {
  return list
    .filter((a) => a.state === "pending" && Date.parse(a.expiresAt) > now)
    .sort((x, y) => Date.parse(x.expiresAt) - Date.parse(y.expiresAt));
}

/** Everything else, newest first. A pending one whose time has passed shows as expired. */
export function decided(list: readonly Approval[], now: number): Approval[] {
  return list
    .filter((a) => a.state !== "pending" || Date.parse(a.expiresAt) <= now)
    .map((a) => (a.state === "pending" ? { ...a, state: "expired" as const } : a))
    .sort((x, y) => Date.parse(y.decidedAt ?? y.expiresAt) - Date.parse(x.decidedAt ?? x.expiresAt));
}

/** Share of the window still left, 0 to 1. */
export function fractionLeft(a: Approval, now: number): number {
  const start = Date.parse(a.createdAt);
  const end = Date.parse(a.expiresAt);
  if (!(end > start)) return 0;
  return Math.min(1, Math.max(0, (end - now) / (end - start)));
}

/** "Unknown voice · hallway tablet, not a registered satellite". */
export function whoAsked(a: Approval): string {
  const p = a.requestedBy?.principal;
  const who =
    p?.name ??
    (p?.kind === "owner"
      ? "You"
      : p?.kind === "unknown"
        ? "Unknown voice"
        : p?.kind === "household"
          ? "Someone in the household"
          : "Jarvis");
  const where = p?.deviceNote ?? p?.satelliteId ?? (p?.via ? p.via.replace(/_/g, " ") : undefined);
  return where ? `${who} · ${where}` : who;
}

export const KIND_WORD: Record<string, string> = {
  "protected-action": "Protected action",
  "plugin-install": "Plugin install",
  "permission-change": "Permission change",
  "secret-entry": "Credential",
  "behaviour-change": "Behaviour change",
  "safe-mode-exit": "Leave safe mode",
  "core-proposal": "Core change",
};
