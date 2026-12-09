// Approval logic the window needs: how serious, how long left, what waits on whom. The decision
// itself is never here: it happens on the house's own page (open_house_page).

import type { ApprovalDetail, ApprovalRow } from "../data/types";

export type Severity = "low" | "medium" | "high" | "critical" | "self";

const RANK: Record<string, number> = { low: 0, medium: 1, self: 1, high: 2, critical: 3 };
/** Approvals that change Jarvis himself, which carry no house risk of their own (core PR 203). */
const SELF_KINDS = new Set([
  "plugin-install",
  "plugin-grant",
  "plugin-upgrade",
  "permission-change",
  "behaviour-change",
  "core-proposal",
  "upgrade-plan",
  "secret-entry",
  "memory-erase",
]);

export const SEVERITY_WORD: Record<Severity, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  critical: "Critical",
  self: "Changes Jarvis",
};

/** The short word beside a row: "High", "Critical", "Changes Jarvis". */
export const SEVERITY_SHORT: Record<Severity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
  self: "Changes Jarvis",
};

export function severityOf(a: Pick<ApprovalRow, "risk" | "kind">): Severity {
  if (a.risk && a.risk in RANK) return a.risk;
  if (a.kind && SELF_KINDS.has(a.kind)) return "self";
  return "medium";
}

export function changesJarvis(a: Pick<ApprovalRow, "kind">): boolean {
  return a.kind !== undefined && SELF_KINDS.has(a.kind);
}

/** A Home Assistant name as words in a sentence: "Front Door" → "front door"; "Sam's Lamp" keeps its case. */
function inSentence(name: string): string {
  return name
    .split(" ")
    .map((w) => (/^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w))
    .join(" ");
}

/**
 * An approval as the boards name it. A house action reads as a sentence ("Unlock front door"); an
 * approval that changes Jarvis keeps the core's "Install: bin collection days" form.
 */
export function titleOf(a: Pick<ApprovalRow, "verb" | "targets"> & { kind?: string }): string {
  if (a.targets.length === 0) return a.verb;
  if (a.kind !== undefined && a.kind !== "protected-action") return `${a.verb}: ${a.targets.join(", ")}`;
  return `${a.verb} ${a.targets.map(inSentence).join(", ")}`;
}

/** Most serious first, then the soonest to lapse (Home's order). */
export function bySeverity<A extends ApprovalRow>(list: readonly A[]): A[] {
  const r = (a: A) => RANK[severityOf(a)] ?? 1.5;
  return [...list].sort(
    (x, y) => r(y) - r(x) || Date.parse(x.expiresAt ?? x.createdAt) - Date.parse(y.expiresAt ?? y.createdAt),
  );
}

/** Home's line when things wait: "Three things need you; the house alarm comes first." */
export function homeNeedsLine(pending: readonly ApprovalRow[], words: readonly string[]): string {
  const first = bySeverity(pending)[0];
  if (!first) return "";
  if (pending.length === 1) return `One thing needs you: ${titleOf(first).toLowerCase()}.`;
  const n = words[pending.length] ?? String(pending.length);
  return `${n} things need you; ${subjectOf(first)} comes first.`;
}

/** What an approval is about, in a sentence: "the house alarm", else its title. */
export function subjectOf(a: Pick<ApprovalRow, "verb" | "targets" | "kind">): string {
  const t = a.targets[0];
  return t && (a.kind ?? "protected-action") === "protected-action"
    ? `the ${inSentence(t)}`
    : titleOf(a).toLowerCase();
}

const expiry = (a: Pick<ApprovalRow, "expiresAt" | "createdAt">): number =>
  Date.parse(a.expiresAt ?? a.createdAt);

/** Milliseconds left before the approval lapses (negative once it has). */
export function leftMs(a: Pick<ApprovalRow, "expiresAt" | "createdAt">, now: number): number {
  return expiry(a) - now;
}

/** The second line of a row: the core's own risk sentence, else what kind of ask it is. */
export function lineOf(a: Pick<ApprovalRow, "riskTitle" | "kind">): string {
  return a.riskTitle ?? (a.kind ? (KIND_WORD[a.kind] ?? "Needs your yes") : "Needs your yes");
}

/** Pending, not yet expired by the clock, soonest expiry first. */
export function pendingNow<A extends ApprovalRow>(list: readonly A[], now: number): A[] {
  return list
    .filter((a) => a.state === "pending" && (a.expiresAt === undefined || expiry(a) > now))
    .sort((x, y) => expiry(x) - expiry(y));
}

/** Everything else, newest first. A pending one whose time has passed shows as expired. */
export function decided<A extends ApprovalRow>(list: readonly A[], now: number): A[] {
  return list
    .filter((a) => a.state !== "pending" || (a.expiresAt !== undefined && expiry(a) <= now))
    .map((a) => (a.state === "pending" ? { ...a, state: "expired" } : a))
    .sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
}

/** Share of the window still left, 0 to 1. */
export function fractionLeft(a: Pick<ApprovalRow, "createdAt" | "expiresAt">, now: number): number {
  const start = Date.parse(a.createdAt);
  const end = expiry(a);
  if (!(end > start)) return 0;
  return Math.min(1, Math.max(0, (end - now) / (end - start)));
}

const VIA: Record<string, string> = {
  satellite: "a house speaker",
  ha_session: "Home Assistant",
  voice: "a house speaker",
  ui: "a screen",
  desk: "Jarvis Desk",
};

/** "An unknown voice, on a house speaker". From the approval's `askedBy`. */
export function whoAsked(a: Pick<ApprovalDetail, "askedBy">): string {
  const k = a.askedBy.kind;
  const who =
    k === "owner"
      ? "You"
      : k === "unknown"
        ? "An unknown voice"
        : k === "household"
          ? "Someone in the household"
          : k === "unattended"
            ? "Jarvis, on a schedule"
            : "Jarvis";
  const via = VIA[a.askedBy.via] ?? a.askedBy.via.replace(/_/g, " ");
  return `${who}, on ${via}`;
}

export const KIND_WORD: Record<string, string> = {
  "protected-action": "Protected action",
  "plugin-install": "New plugin",
  "plugin-grant": "Plugin permission",
  "plugin-upgrade": "Plugin upgrade",
  "permission-change": "Permission change",
  "secret-entry": "Credential",
  "behaviour-change": "Behaviour change",
  "safe-mode-exit": "Leave safe mode",
  "core-proposal": "Core change",
  "upgrade-plan": "Upgrade plan",
  "memory-erase": "Forget everything",
};
