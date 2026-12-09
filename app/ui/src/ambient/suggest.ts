// What the summon bar offers for a query: ask Jarvis, jump to a page, an approval waiting, a recent
// line. Pure (tested in suggest.test.ts).

import type { ApprovalRow } from "../data/types";
import { titleOf } from "../state/approvals";
import type { Line } from "../state/desk";

export interface Suggestion {
  kind: "ask" | "jump" | "approval" | "recent";
  id: string;
  title: string;
  detail: string;
  /** For jumps: the hash path to open. */
  path?: string;
  /** For asks and recents: the words to send. */
  text?: string;
  /** For approvals. */
  approvalId?: string;
}

export const JUMPS: { id: string; path: string; title: string; words: string[] }[] = [
  { id: "home", path: "/home", title: "Home", words: ["home", "orb"] },
  {
    id: "approvals",
    path: "/approvals",
    title: "Needs you",
    words: ["needs", "approvals", "approve", "yes", "waiting"],
  },
  {
    id: "conversations",
    path: "/conversations",
    title: "Conversations",
    words: ["conversations", "history", "chat"],
  },
  { id: "activity", path: "/activity", title: "Activity", words: ["activity", "turns", "traces", "spans"] },
  {
    id: "house",
    path: "/house",
    title: "House & budget",
    words: ["house", "system", "budget", "health", "safe mode", "cost", "evals", "quality"],
  },
  {
    id: "upgrades",
    path: "/jarvis/upgrades",
    title: "Jarvis: upgrades",
    words: ["jarvis", "upgrades", "changelog", "trial"],
  },
  {
    id: "skills",
    path: "/jarvis/skills",
    title: "Jarvis: skills",
    words: ["skills", "plugins", "tools", "can't do"],
  },
  { id: "memory", path: "/jarvis/memory", title: "Jarvis: memory", words: ["memory", "remember"] },
  {
    id: "things",
    path: "/things",
    title: "Your things",
    words: ["things", "shopping", "music", "timers", "recipes"],
  },
  {
    id: "thispc",
    path: "/thispc",
    title: "This PC",
    words: ["this pc", "computer", "media keys", "volume", "lock", "apps"],
  },
  {
    id: "settings",
    path: "/settings",
    title: "Settings",
    words: ["settings", "address", "certificate", "wake word", "hotkey", "theme", "sign out"],
  },
];

export function suggestions(
  query: string,
  pending: readonly ApprovalRow[],
  lines: readonly Line[],
  opts: { simple?: boolean } = {},
): Suggestion[] {
  const q = query.trim().toLowerCase();
  const out: Suggestion[] = [];
  if (q) {
    out.push({
      kind: "ask",
      id: "ask",
      title: `Ask Jarvis: “${query.trim()}”`,
      detail: "He acts and answers here",
      text: query.trim(),
    });
  }
  const pages = opts.simple ? JUMPS.filter((j) => j.id === "home" || j.id === "settings") : JUMPS;
  const jumps = q
    ? pages.filter(
        (j) => j.title.toLowerCase().includes(q) || j.words.some((w) => w.startsWith(q) || q.startsWith(w)),
      )
    : pending.length > 0 && !opts.simple
      ? pages.filter((j) => j.id === "approvals")
      : [];
  for (const j of jumps.slice(0, 3)) {
    out.push({
      kind: "jump",
      id: `jump-${j.id}`,
      title: `Jump to ${j.title}`,
      detail:
        j.id === "approvals" && pending.length > 0
          ? pending
              .slice(0, 3)
              .map((a) => titleOf(a))
              .join(" · ")
          : "Opens the Jarvis window",
      path: j.path,
    });
  }
  if (!q) {
    for (const a of pending.slice(0, 2)) {
      out.push({
        kind: "approval",
        id: `apr-${a.id}`,
        title: `Needs your yes: ${titleOf(a)}`,
        detail: "Opens the house's approval page",
        approvalId: a.id,
      });
    }
    const said = [...lines].reverse().filter((l) => l.who === "you");
    const seen = new Set<string>();
    for (const l of said) {
      if (seen.has(l.text) || seen.size >= 3) continue;
      seen.add(l.text);
      out.push({
        kind: "recent",
        id: `recent-${l.id}`,
        title: `Recent: “${l.text}”`,
        detail: "Ask it again",
        text: l.text,
      });
    }
  }
  return out;
}
