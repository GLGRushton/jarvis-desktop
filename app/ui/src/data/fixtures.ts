// Fictional core answers for the fixture shell (`pnpm dev`, screenshots, tests). The bulk is a copy
// of the design's fixtures.json (all fictional; entity ids from the test house); the extras below
// fill the routes that file has no data for (who am I, the plugin catalogue, a member's view) and
// the fixed risk wording, which the real core sends from its policy table.

import raw from "./fixtures.json";
import type {
  Approval,
  ApprovalsPage,
  Budget,
  Catalog,
  ChangelogEntry,
  Evals,
  Gap,
  Health,
  Plugin,
  PluginsPage,
  Proposal,
  ProposalsPage,
  RiskLine,
  Span,
  Turn,
  TurnDetail,
  TurnsPage,
  WhoAmI,
} from "./types";

export const FIXTURE_NOW = Date.parse(raw._meta.now);

/** Wording in the style of the core's fixed risk sentences (prototype copy; the core sends its own). */
const RISK_TEXT: Record<string, Omit<RiskLine, "id">> = {
  disarms_alarm: {
    severity: "critical",
    title: "Turns the alarm off",
    detail: "The house alarm stops watching doors and motion until someone arms it again.",
  },
  unsecures_protected: {
    severity: "high",
    title: "Makes the house less secure",
    detail:
      "This opens or unlocks something marked as protected. It stays that way until someone secures it.",
  },
  code_in_conversation: {
    severity: "medium",
    title: "A code was said in this conversation",
    detail:
      "Someone spoke a code near a microphone. Jarvis did not keep it. Change the code if others could hear.",
  },
  house_away: {
    severity: "medium",
    title: "The house is set to away",
    detail: "Nobody is meant to be home, so no one may be there to notice.",
  },
  unknown_speaker: {
    severity: "medium",
    title: "Jarvis doesn't know who asked",
    detail: "The voice did not match anyone in the household.",
  },
  changes_jarvis: {
    severity: "medium",
    title: "Changes what Jarvis can do",
    detail: "This adds a new skill to Jarvis himself. It can be reverted at any time from Upgrades.",
  },
  other_room: {
    severity: "low",
    title: "Asked from another room",
    detail: "The request came from a different room from the thing it changes.",
  },
};

function withRiskText(a: Approval): Approval {
  return {
    ...a,
    risks: a.risks.map((r) => (typeof r === "string" ? { id: r, ...(RISK_TEXT[r] ?? {}) } : r)),
  };
}

const MEMBER_APPROVAL: Approval = {
  id: "apr_01KCJ8H1",
  level: 2,
  kind: "protected-action",
  verb: "Open",
  targets: ["Driveway Gate"],
  summary: "Open: Driveway Gate",
  risks: ["unsecures_protected"],
  wantsCode: true,
  requestedBy: { principal: { kind: "household", via: "voice", deviceNote: "kitchen satellite" } },
  createdAt: "2026-12-08T19:40:10Z",
  expiresAt: "2026-12-08T19:44:10Z",
  state: "pending",
  outcome: null,
  uiRisk: "medium",
};

const EXTRA_DECIDED: Approval[] = [
  {
    id: "apr_01KCG7S2",
    kind: "protected-action",
    verb: "Lights off",
    targets: ["The Snug"],
    summary: "Lights off: The Snug",
    risks: ["other_room"],
    createdAt: "2026-12-07T21:02:00Z",
    expiresAt: "2026-12-07T21:04:00Z",
    decidedAt: "2026-12-07T21:02:40Z",
    state: "approved",
    decidedBy: { channel: "notification" },
    outcome: "done",
  },
  {
    id: "apr_01KCF3T9",
    kind: "protected-action",
    verb: "Arm",
    targets: ["House Alarm (away)"],
    summary: "Arm: House Alarm (away)",
    risks: ["unknown_speaker"],
    createdAt: "2026-12-05T08:11:00Z",
    expiresAt: "2026-12-05T08:13:00Z",
    state: "expired",
    outcome: null,
  },
];

const CATALOG: Catalog = {
  vocabulary: "jarvis.view/1.0",
  plugins: [
    {
      plugin: "shopping",
      commit: "5c1e2d0",
      title: "Shopping",
      icon: "cart",
      accent: "green",
      tile: { size: ["1x1"] },
      screens: [{ id: "list", title: "Shopping" }],
      commands: [{ title: "Add to shopping list", tool: "add", field: "text" }],
    },
    {
      plugin: "media",
      commit: "60a7f3e",
      title: "Music",
      icon: "music",
      accent: "brass",
      tile: { size: ["2x1"] },
      screens: [{ id: "now", title: "Now playing" }],
    },
    {
      plugin: "timers",
      commit: "2b9e41a",
      title: "Timers",
      icon: "timer",
      accent: "cyan",
      tile: { size: ["1x1"] },
      screens: [{ id: "list", title: "Timers" }],
    },
    {
      plugin: "lights",
      commit: "e4a9c13",
      title: "Lights",
      icon: "bulb",
      accent: "brass",
      tile: { size: ["1x1"] },
      screens: [{ id: "rooms", title: "Lights" }],
    },
    {
      plugin: "recipes",
      commit: "81c0f7d",
      title: "Recipes",
      icon: "book",
      accent: "green",
      tile: { size: ["1x1"] },
      screens: [{ id: "tonight", title: "Recipes" }],
    },
    {
      plugin: "kitchen-conversions",
      commit: "4e7a1d2",
      title: "Kitchen conversions",
      icon: "scale",
      accent: "violet",
      tile: null,
      screens: [],
    },
    {
      plugin: "bins",
      commit: "9b2d4e1",
      title: "Bins",
      icon: "bin",
      accent: "green",
      tile: { size: ["1x1"] },
      screens: [],
    },
  ],
};

interface RawTurn extends Turn {
  tsIso?: string;
}

const turns = raw.turns as unknown as RawTurn[];
const spans = raw.spans as unknown as Record<string, Span[]>;

/** A member sees when and where the owner spoke, never his words (H-05). */
function forMember(t: Turn): Turn {
  if (t.principal !== "owner") return t;
  return { ...t, transcript: null, reply: null, wordsPrivate: true };
}

export interface FixtureAnswer {
  data: unknown;
  fetched_at_ms: number;
  stale: boolean;
  stale_reason: string | null;
}

/** What the fixture core answers for `route`. Throws the shell's error strings like the real one. */
export async function fixtureCoreGet(route: string, params: URLSearchParams): Promise<FixtureAnswer> {
  const fail = params.get("core");
  if (fail) throw fail;
  const member = params.get("who") === "member";
  const stale = params.get("stale") === "1";
  const fetched = stale ? FIXTURE_NOW - 6 * 60_000 : Date.now();
  const ok = (data: unknown): FixtureAnswer => ({
    data,
    fetched_at_ms: fetched,
    stale,
    stale_reason: stale ? "unreachable" : null,
  });
  const [path] = route.split("?");

  switch (path) {
    case "/api/v1/whoami": {
      const who: WhoAmI = member
        ? { name: "Sam", isOwner: false, approver: true, uiMode: null }
        : { name: null, isOwner: true, approver: true, uiMode: null };
      return ok(who);
    }
    case "/api/v1/turns": {
      const list = member ? turns.map(forMember) : turns;
      const page: TurnsPage = { turns: list, nextBefore: null };
      return ok(page);
    }
    case "/api/v1/approvals": {
      let list = [...(raw.approvals as unknown as Approval[]), ...EXTRA_DECIDED];
      if (params.get("held") === "0") list = list.filter((a) => a.state !== "pending");
      if (member) list = [MEMBER_APPROVAL];
      const page: ApprovalsPage = { approvals: list.map(withRiskText) };
      return ok(page);
    }
    case "/api/v1/health": {
      const h = raw.health as unknown as Health;
      const safe = params.get("safe") === "1";
      return ok(
        safe
          ? {
              ...h,
              safeMode: true,
              safeModeSince: "2026-12-08T19:12:00Z",
              safeModeReason: "three failed turns in a row",
            }
          : h,
      );
    }
    case "/api/v1/budget":
      return ok(raw.budget as unknown as Budget);
    case "/api/v1/evals":
      return ok(raw.evals as unknown as Evals);
    case "/api/v1/gaps":
      return ok({ gaps: raw.gaps as unknown as Gap[] });
    case "/api/v1/plugins": {
      const page: PluginsPage = { plugins: raw.plugins as unknown as Plugin[] };
      return ok(page);
    }
    case "/api/v1/proposals": {
      const page: ProposalsPage = {
        proposals: raw.proposals as unknown as Proposal[],
        changelog: raw.changelog as unknown as ChangelogEntry[],
      };
      return ok(page);
    }
    case "/ui/v1/catalog":
      return ok(CATALOG);
    default: {
      const m = /^\/api\/v1\/turn\/([^/]+)$/.exec(path ?? "");
      if (m?.[1]) {
        const id = decodeURIComponent(m[1]);
        const t = turns.find((x) => x.traceId === id);
        if (!t) throw "not_found";
        const detail: TurnDetail = { turn: member ? forMember(t) : t, spans: spans[id] ?? [] };
        return ok(detail);
      }
      // Like the real core: a route that is not served yet (memory, Phase 2) is a 404.
      throw "not_found";
    }
  }
}
