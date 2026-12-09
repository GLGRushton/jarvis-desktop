// The fixture house: fictional core answers for the fixture shell (`pnpm dev`, screenshots,
// tests), in exactly the shapes the real core sends. `wire.test.ts` checks every answer here
// against samples the core's own builders produced (`wire-samples/`), so a field the core does not
// send cannot hide here, the mistake that once made every screen look right against fixtures and
// wrong against the house. Everything is invented: no real names, rooms or devices.

import type {
  ApprovalDetail,
  ApprovalRow,
  ApprovalsPage,
  Budget,
  Catalog,
  ChangelogPage,
  Evals,
  Gap,
  Health,
  HomeFacts,
  MemoryPage,
  PluginsPage,
  Proposal,
  ProposalsPage,
  Span,
  Turn,
  TurnDetail,
  TurnsPage,
  WhoAmI,
} from "./types";

export const FIXTURE_NOW = Date.parse("2026-12-08T19:42:00Z");
const at = (iso: string) => Date.parse(iso);
const COMMIT = (c: string) => c.repeat(40).slice(0, 40);

type T = Omit<Turn, "room" | "said" | "reply" | "wordsPrivate"> & {
  room: string | null;
  said: string | null;
  reply: string | null;
  /** Whose words: a member's are private to the owner. */
  by?: "member";
};

const row = (
  id: string,
  iso: string,
  source: string,
  principal: string,
  lane: string,
  status: string,
  room: string | null,
  said: string | null,
  reply: string | null,
  costMicroUsd: number | null,
  firstSpeakableMs: number | null,
  by?: "member",
): T => ({
  id,
  startedMs: at(iso),
  lane,
  status,
  source,
  principal,
  firstSpeakableMs,
  fullReplyMs: firstSpeakableMs === null ? null : firstSpeakableMs + 1200,
  costMicroUsd,
  room,
  said,
  reply,
  ...(by ? { by } : {}),
});

const TURNS: T[] = [
  row(
    "01KCJ8Q3V2XW7H9D4B1F6R0T2A",
    "2026-12-08T19:38:12Z",
    "satellite",
    "household",
    "quick",
    "ok",
    "kitchen",
    "Add oat milk and two lemons to the shopping list",
    "Oat milk and two lemons are on the list, sir.",
    2310,
    1840,
  ),
  row(
    "01KCJ8NZ4M0P5S2E8Q7K3V9C1B",
    "2026-12-08T19:31:40Z",
    "satellite",
    "unknown",
    "local",
    "ok",
    "living_room",
    "Turn on the reading lamp",
    "Turned on the light",
    null,
    640,
  ),
  row(
    "01KCJ8KA7R6T1W3Y5H2N8D4F0E",
    "2026-12-08T19:24:05Z",
    "satellite",
    "household",
    "quick",
    "ok",
    "living_room",
    "Play the next chapter of my book in here",
    "Resuming chapter fourteen in the living room, sir.",
    4120,
    2050,
  ),
  row(
    "01KCJ8G8B5C2D9E4F7A1H6J3K0",
    "2026-12-08T19:10:51Z",
    "ha_session",
    "owner",
    "quick",
    "ok",
    null,
    "What's the forecast for tomorrow morning",
    "Dry until about eleven, sir, then light rain. Six degrees at eight o'clock.",
    1980,
    1720,
  ),
  row(
    "01KCJ8D1E3F5G7H9J2K4M6N8P0",
    "2026-12-08T18:57:33Z",
    "satellite",
    "unknown",
    "quick",
    "degraded",
    "hallway",
    "Unlock the front door",
    "That's gone to the phone for approval.",
    780,
    2410,
  ),
  row(
    "01KCJ8B0M2N4P6Q8R0S2T4V6W8",
    "2026-12-08T18:50:20Z",
    "ha_session",
    "household",
    "quick",
    "ok",
    null,
    "Remind me to call the vet tomorrow",
    "I'll remind you at nine tomorrow.",
    1650,
    1530,
    "member",
  ),
  row(
    "01KCJ8A6Q8R0S2T4V6W8X0Y2Z4",
    "2026-12-08T18:44:19Z",
    "satellite",
    "unknown",
    "local",
    "ok",
    "kitchen",
    "Set a timer for twelve minutes",
    "Timer set for 12 minutes",
    null,
    590,
  ),
  row(
    "01KCJ86M2N4P6Q8R0S2T4V6W8X",
    "2026-12-08T18:30:02Z",
    "satellite",
    "household",
    "quick",
    "ok",
    "office",
    "Can you learn to tell me when the bins go out",
    "I can't yet, sir, but I can upgrade myself: it needs a new plugin. Shall I draw up a plan?",
    3870,
    1960,
  ),
  row(
    "01KCJ83X5Y7Z9A1B3C5D7E9F1G",
    "2026-12-08T18:12:47Z",
    "ha_session",
    "owner",
    "quick",
    "ok",
    null,
    "Research quiet dehumidifiers for the bathroom and send me a summary",
    "Leave it with me, sir. I'll send the summary to your phone.",
    2150,
    1890,
  ),
  row(
    "01KCJ7ZR8S0T2V4W6X8Y0Z2A4B",
    "2026-12-08T17:55:10Z",
    "satellite",
    "unknown",
    "local",
    "ok",
    "main_bedroom",
    "Close the bedroom blinds",
    "Closed the blinds",
    null,
    610,
  ),
  row(
    "01KCJ7W3C5D7E9F1G3H5J7K9M1",
    "2026-12-08T17:40:36Z",
    "satellite",
    "household",
    "quick",
    "ok",
    "kitchen",
    "How many grams is a cup of flour",
    "About a hundred and twenty-five grams, sir.",
    3340,
    2280,
  ),
  row(
    "01KCJ7S9N1P3Q5R7S9T1V3W5X7",
    "2026-12-08T17:21:58Z",
    "satellite",
    "household",
    "quick",
    "error",
    "living_room",
    "What's the pollen count today",
    "I'm afraid that isn't working at the moment.",
    1420,
    null,
  ),
  row(
    "01KCJ7P2Y4Z6A8B0C2D4E6F8G0",
    "2026-12-08T17:03:44Z",
    "schedule",
    "unattended",
    "quick",
    "ok",
    null,
    null,
    null,
    1610,
    null,
  ),
  row(
    "01KCHZK4D6F8G0H2J4K6M8N0P2",
    "2026-12-07T21:15:09Z",
    "ha_session",
    "household",
    "quick",
    "ok",
    null,
    "What time does the pharmacy shut",
    "Half past six on weekdays.",
    1720,
    1610,
    "member",
  ),
  row(
    "01KCHQ2B4C6D8E0F2G4H6J8K0M",
    "2026-12-07T13:02:00Z",
    "satellite",
    "household",
    "quick",
    "ok",
    "hallway",
    "Open the driveway gate",
    "Opening the driveway gate, sir.",
    1890,
    1930,
  ),
];

/** The member's own turns are hers to read; the owner sees only that they happened (H-05). */
function forViewer(t: T, member: boolean): Turn {
  const { by, ...rest } = t;
  const hidden = member ? by !== "member" && t.source === "ha_session" : by === "member";
  return hidden ? { ...rest, said: null, reply: null, wordsPrivate: true } : { ...rest, wordsPrivate: false };
}

const span = (name: string, offsetMs: number, tookMs: number, extra: Partial<Span> = {}): Span => ({
  name,
  offsetMs,
  tookMs,
  status: "ok",
  errorType: null,
  model: null,
  tool: null,
  attrs: null,
  ...extra,
});
const content = (kind: string, offsetMs: number) =>
  span("jarvis.content", offsetMs, 0, { attrs: JSON.stringify({ "jarvis.content.kind": kind }) });

function detail(t: T, member: boolean): TurnDetail {
  const shown = forViewer(t, member);
  const visible = !shown.wordsPrivate;
  const fs = t.firstSpeakableMs ?? 900;
  const spans: Span[] = [
    span("invoke_agent jarvis", 0, fs + 1200),
    content("transcript", 3),
    span("jarvis.prefetch", 4, 6),
    span("chat", 18, fs - 120, { model: t.lane === "local" ? null : "claude-sonnet-5-5" }),
    ...(t.status === "error"
      ? [
          span("execute_tool pollen__today", fs - 90, 400, {
            status: "error",
            errorType: "timeout",
            tool: "pollen__today",
          }),
        ]
      : []),
    ...(t.status === "degraded"
      ? [span("jarvis.policy.decide", fs - 80, 1, { attrs: JSON.stringify({ decision: "hold" }) })]
      : []),
    content("reply", fs + 1150),
  ].map((s) => (visible ? s : { ...s, attrs: null }));
  return {
    id: t.id,
    startedMs: t.startedMs,
    lane: t.lane,
    status: t.status,
    source: t.source,
    principal: t.principal,
    band: null,
    room: t.room,
    thread: `thr_${t.id.slice(-8).toLowerCase()}`,
    route: "2026-12-07.1",
    rung: 0,
    hedge: t.lane === "quick" ? "fired_primary_won" : null,
    winner: t.lane === "quick" ? "claude-sonnet-5-5" : null,
    firstTokenMs: t.firstSpeakableMs === null ? null : t.firstSpeakableMs - 20,
    firstSpeakableMs: t.firstSpeakableMs,
    fullReplyMs: t.fullReplyMs,
    modelCalls: t.lane === "local" ? 0 : 1,
    toolCalls: t.status === "error" ? 1 : 0,
    costMicroUsd: t.costMicroUsd,
    coreVersion: "2026.12.8-140",
    contentVisible: visible,
    contentRemoved: false,
    spans,
    content: visible
      ? [
          { span: "jarvis.content", text: t.said },
          { span: "jarvis.content", text: t.reply },
        ]
      : [],
  };
}

const APPROVALS: (ApprovalRow & {
  detail: Omit<ApprovalDetail, keyof ApprovalRow | "risks"> & { risks: ApprovalDetail["risks"] };
})[] = [
  {
    id: "apr_01KCJ8D2",
    verb: "Unlock",
    targets: ["Front Door"],
    state: "pending",
    createdAt: "2026-12-08T19:41:31Z",
    kind: "protected-action",
    expiresAt: "2026-12-08T19:43:31Z",
    risk: "high",
    riskTitle: "Makes the house less secure",
    detail: {
      risks: [
        {
          title: "Makes the house less secure",
          detail:
            "Approving unlocks or opens a door, gate, garage door, window or valve. It stays that way until someone puts it back.",
        },
        {
          title: "Jarvis doesn't know who asked",
          detail: "The voice did not match anyone in the household.",
        },
      ],
      askedBy: { kind: "unknown", via: "satellite" },
      outcome: null,
      turnId: "01KCJ8D1E3F5G7H9J2K4M6N8P0",
      mayDecide: true,
      wantsCode: true,
    },
  },
  {
    id: "apr_01KCJ8F7",
    verb: "Disarm",
    targets: ["House Alarm"],
    state: "pending",
    createdAt: "2026-12-08T19:41:50Z",
    kind: "protected-action",
    expiresAt: "2026-12-08T19:43:50Z",
    risk: "critical",
    riskTitle: "Turns the alarm off",
    detail: {
      risks: [
        {
          title: "Turns the alarm off",
          detail: "The house alarm stops watching doors and motion until someone arms it again.",
        },
        {
          title: "The house is set to away",
          detail: "Nobody is meant to be home, so no one may be there to notice.",
        },
      ],
      askedBy: { kind: "unknown", via: "satellite" },
      outcome: null,
      turnId: null,
      mayDecide: true,
      wantsCode: true,
    },
  },
  {
    id: "apr_01KCJ5B0",
    verb: "Install the plugin",
    targets: ["bins at 9b2d4e1f0a3c"],
    state: "pending",
    createdAt: "2026-12-08T16:20:00Z",
    kind: "plugin-install",
    expiresAt: "2026-12-09T16:20:00Z",
    risk: null,
    riskTitle: null,
    detail: {
      risks: [],
      askedBy: { kind: "owner", via: "ha_session" },
      outcome: null,
      turnId: null,
      mayDecide: true,
      wantsCode: false,
    },
  },
  {
    id: "apr_01KCH2R9",
    verb: "Open",
    targets: ["Driveway Gate"],
    state: "approved",
    createdAt: "2026-12-07T13:02:11Z",
    kind: "protected-action",
    expiresAt: "2026-12-07T13:04:11Z",
    risk: "high",
    riskTitle: "Makes the house less secure",
    detail: {
      risks: [],
      askedBy: { kind: "household", via: "satellite" },
      outcome: "done",
      turnId: null,
      mayDecide: false,
      wantsCode: false,
    },
  },
  {
    id: "apr_01KCG7S2",
    verb: "Turn off",
    targets: ["Snug Lamp"],
    state: "approved",
    createdAt: "2026-12-07T21:02:00Z",
    kind: "protected-action",
    expiresAt: "2026-12-07T21:04:00Z",
    risk: "low",
    riskTitle: "Asked from another room",
    detail: {
      risks: [],
      askedBy: { kind: "household", via: "satellite" },
      outcome: "done",
      turnId: null,
      mayDecide: false,
      wantsCode: false,
    },
  },
  {
    id: "apr_01KCF3T9",
    verb: "Arm",
    targets: ["House Alarm (away)"],
    state: "expired",
    createdAt: "2026-12-05T08:11:00Z",
    kind: "protected-action",
    expiresAt: "2026-12-05T08:13:00Z",
    risk: "medium",
    riskTitle: "Jarvis doesn't know who asked",
    detail: {
      risks: [],
      askedBy: { kind: "unknown", via: "satellite" },
      outcome: null,
      turnId: null,
      mayDecide: false,
      wantsCode: false,
    },
  },
];

const MEMBER_APPROVAL = {
  id: "apr_01KCJ8H1",
  verb: "Open",
  targets: ["Driveway Gate"],
  state: "pending",
  createdAt: "2026-12-08T19:40:10Z",
  kind: "protected-action",
  expiresAt: "2026-12-08T19:44:10Z",
  risk: "high" as const,
  riskTitle: "Makes the house less secure",
  detail: {
    risks: [
      {
        title: "Makes the house less secure",
        detail: "Approving opens the gate. It stays open until someone closes it.",
      },
    ],
    askedBy: { kind: "household", via: "satellite" },
    outcome: null,
    turnId: null,
    mayDecide: true,
    wantsCode: true,
  },
};

const rowOf = ({ detail: _d, ...r }: (typeof APPROVALS)[number]): ApprovalRow => r;
const detailOf = (a: (typeof APPROVALS)[number]): ApprovalDetail => ({
  id: a.id,
  kind: a.kind,
  verb: a.verb,
  targets: a.targets,
  risks: a.detail.risks,
  state: a.state,
  askedBy: a.detail.askedBy,
  createdAt: a.createdAt,
  expiresAt: a.expiresAt ?? a.createdAt,
  outcome: a.detail.outcome,
  turnId: a.detail.turnId,
  mayDecide: a.detail.mayDecide && a.state === "pending",
  wantsCode: a.detail.wantsCode,
});

/** The fixture house's approvals as the list row and the detail page send them (for tests). */
export const APPROVAL_FIXTURES = APPROVALS.map((a) => ({ row: rowOf(a), detail: detailOf(a) }));

export const HEALTH: Health = {
  imageTag: "2026.12.8-140",
  integrationVersion: "0.1.1",
  budget: { monthToDateMicroUsd: 12_370_000, rung: 0 },
  safeMode: false,
  exposure: { ok: true, checkedAtMs: at("2026-12-08T09:20:12Z") },
  startupAudit: { ok: false, notices: ["weather_entity not set"], checkedAtMs: at("2026-12-08T09:18:40Z") },
  lastSweepMs: at("2026-12-08T09:30:00Z"),
  lastEvalRunMs: at("2026-12-08T02:10:00Z"),
  disk: { used: 0.41, alertFraction: 0.8 },
  signals: {
    lastRunMs: at("2026-12-08T09:45:00Z"),
    overrides: "soft",
    detectors: [
      "manual_override@1",
      "repeat_rephrase@1",
      "explicit_negative@1",
      "abandoned_turn@1",
      "tool_error@1",
    ],
    weeks: [{ week: "2026-12-07", lane: "quick", turns: 41, flagged: 2, rates: { tool_error: 0.024 } }],
  },
  nowMs: FIXTURE_NOW,
};

export const BUDGET: Budget = {
  month: "2026-12",
  rung: 0,
  capMicroUsd: 100_000_000,
  totalMicroUsd: 12_370_000,
  byLane: { quick: 11_520_000, background: 240_000, eval: 610_000 },
  spendLimitHit: false,
  next: {
    rung: 1,
    atMicroUsd: 60_000_000,
    remainingMicroUsd: 47_630_000,
    effect: "Evals weekly or on the cheap model; consolidation through Batches only.",
  },
};

const EVALS: Evals = {
  runs: [
    {
      id: "evr_01KCJ1N8",
      atMs: at("2026-12-08T02:10:00Z"),
      trigger: "nightly",
      mode: "cassette",
      coreVersion: "2026.12.8-140",
      costMicroUsd: 610_000,
      passed: 418,
      failed: 3,
      notScored: 2,
    },
    {
      id: "evr_01KCGW2C",
      atMs: at("2026-12-07T02:10:00Z"),
      trigger: "nightly",
      mode: "cassette",
      coreVersion: "2026.12.7-121",
      costMicroUsd: 598_000,
      passed: 415,
      failed: 5,
      notScored: 1,
    },
  ],
};

const GAPS: Gap[] = [
  {
    key: "bin collection days",
    count: 4,
    counted: 3,
    firstMs: at("2026-11-14T09:22:00Z"),
    lastMs: at("2026-12-08T18:30:02Z"),
    latest: "can you learn to tell me when the bins go out",
    missing: "no_tool",
    suggestedRung: "5",
    offer: true,
  },
  {
    key: "garden lights timer",
    count: 2,
    counted: 2,
    firstMs: at("2026-11-29T09:00:00Z"),
    lastMs: at("2026-12-05T18:45:00Z"),
    latest: "put the garden lights on a timer",
    missing: "entity_not_exposed",
    suggestedRung: "0",
    offer: false,
  },
];

const PROPOSALS: Proposal[] = [
  {
    id: "prp_01KCF0A1",
    title: "Bin collection days",
    state: "awaiting_approval",
    reason: null,
    held: null,
    tier: 2,
    rung: 5,
    subject: { kind: "plugin", name: "bins", commit: COMMIT("9b2d4e1f0a3c") },
    createdAt: "2026-12-06T18:30:02Z",
    updatedAt: "2026-12-08T16:20:00Z",
    expiresAt: "2026-12-09T16:20:00Z",
    origin: { kind: "gap", groupKey: "f".repeat(64), turnIds: ["01KCJ86M2N4P6Q8R0S2T4V6W8X"] },
    noticed: "can you learn to tell me when the bins go out",
    waitingForPlanTap: false,
    plan: null,
    gate: {
      reportId: "gate_01KCJ4ZT",
      outcome: "awaiting_approval",
      attempt: 2,
      checksPassed: 12,
      checksFailed: 0,
      checksTotal: 12,
      goldenBefore: 418,
      goldenAfter: 418,
      regressed: 0,
      fixed: 0,
      reviewer: "no_objection",
    },
    trial: null,
    waitingApprovalIds: ["apr_01KCJ5B0"],
  },
  {
    id: "prp_01KCC7M4",
    title: "Kitchen conversions",
    state: "on_trial",
    reason: null,
    held: null,
    tier: 1,
    rung: 1,
    subject: { kind: "skill", name: "kitchen-conversions", commit: COMMIT("4e7a1d2c9b0f") },
    createdAt: "2026-12-03T20:11:00Z",
    updatedAt: "2026-12-05T09:14:00Z",
    expiresAt: null,
    origin: { kind: "gap", groupKey: "e".repeat(64), turnIds: [] },
    noticed: "how many grams is a cup of flour",
    waitingForPlanTap: false,
    plan: null,
    gate: null,
    trial: {
      id: "trl_01KCD2KC",
      subject: { kind: "skill", name: "kitchen-conversions", commit: COMMIT("4e7a1d2c9b0f") },
      startedAt: "2026-12-05T09:14:00Z",
      endsAt: "2026-12-12T09:14:00Z",
      relevantTurns: 23,
      hardSignals: 0,
      extended: false,
    },
    waitingApprovalIds: [],
  },
  {
    id: "prp_01KCH0G3",
    title: null,
    state: "noticed",
    reason: null,
    held: null,
    tier: null,
    rung: 0,
    subject: null,
    createdAt: "2026-12-05T18:45:00Z",
    updatedAt: "2026-12-05T18:45:00Z",
    expiresAt: null,
    origin: { kind: "gap", groupKey: "d".repeat(64), turnIds: [] },
    noticed: "put the garden lights on a timer",
    waitingForPlanTap: true,
    plan: null,
    gate: null,
    trial: null,
    waitingApprovalIds: [],
  },
];

const CHANGELOG: ChangelogPage = {
  kept: 1,
  changes: [
    {
      id: "prp_01KBX2",
      proposalId: "prp_01KBX2",
      entry: "proposal",
      at: "2026-12-01T10:00:00Z",
      state: "kept",
      reason: "trial_passed",
      title: "Say the oven timer's name",
      subject: { kind: "skill", name: "timer-names" },
      revert: { can: true },
    },
    {
      id: "prp_01KBR8:revert",
      proposalId: "prp_01KBR8",
      entry: "revert",
      at: "2026-11-27T21:40:00Z",
      state: "reverted",
      reason: null,
      title: "Pollen count",
      subject: { kind: "plugin", name: "pollen" },
      revert: null,
    },
  ],
};

const PLUGINS: PluginsPage = {
  canFetch: true,
  running: [
    {
      plugin: "shopping",
      commit: COMMIT("5c1e2d0b8a7f"),
      screens: true,
      status: "active",
      tools: ["add", "read", "update", "history"],
      upgradeWaiting: null,
    },
    {
      plugin: "media",
      commit: COMMIT("60a7f3e91b2c"),
      screens: true,
      status: "active",
      tools: ["play", "pause", "continue_book"],
      upgradeWaiting: null,
    },
    {
      plugin: "timers",
      commit: COMMIT("2b9e41a7c3d5"),
      screens: true,
      status: "active",
      tools: ["timer_set", "timer_cancel"],
      upgradeWaiting: null,
    },
    {
      plugin: "kitchen-conversions",
      commit: COMMIT("4e7a1d2c9b0f"),
      screens: false,
      status: "trial",
      tools: ["convert"],
      upgradeWaiting: null,
    },
  ],
  waiting: [
    {
      approvalId: "apr_01KCJ5B0",
      kind: "new",
      plugin: "bins",
      commit: COMMIT("9b2d4e1f0a3c"),
      previous: null,
      tools: ["next_collection"],
      expiresAt: "2026-12-09T16:20:00Z",
    },
  ],
};

const MEMORY: MemoryPage = {
  role: "owner",
  pending: [
    { id: "fct_01KC9", text: "Is away the week of the 22nd.", kind: "event", learnt: "2026-12-08T18:10:00Z" },
  ],
  active: [
    {
      id: "fct_01KC1",
      text: "Takes his tea with oat milk, no sugar.",
      kind: "preference",
      learnt: "2026-11-21T08:14:00Z",
    },
    {
      id: "fct_01KC2",
      text: "The bins go out on Tuesday evenings.",
      kind: "routine",
      learnt: "2026-11-24T19:02:00Z",
    },
    {
      id: "fct_01KC3",
      text: "Prefers the living room speaker for audiobooks.",
      kind: "preference",
      learnt: "2026-12-02T20:31:00Z",
    },
  ],
};

const CATALOG: Catalog = {
  vocabulary: "jarvis.view/1",
  mode: "full",
  role: "owner",
  plugins: [],
};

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
  /** Pages the core keeps for administrators: a member is refused at ingress. */
  const adminOnly = (data: unknown) => {
    if (member) throw "not_allowed";
    return ok(data);
  };
  const path = route.split("?")[0] ?? "";
  const pending = params.get("held") === "0" ? [] : APPROVALS;
  const approvals = member
    ? [MEMBER_APPROVAL]
    : params.get("held") === "0"
      ? APPROVALS.filter((a) => a.state !== "pending")
      : pending;

  switch (path) {
    case "/api/v1/whoami": {
      const who: WhoAmI = member
        ? { isOwner: false, name: "Sam", uiMode: "simple" }
        : { isOwner: true, name: null, uiMode: "full" };
      return ok(who);
    }
    case "/api/v1/home": {
      const facts: HomeFacts = member
        ? { temperature: { value: 19, unit: "°C", where: "inside" }, memory: true }
        : {
            temperature: { value: 19, unit: "°C", where: "inside" },
            memory: true,
            locks: { total: 3, notLocked: 0, unknown: 0 },
            people: { count: 2, occupied: true },
          };
      return ok(facts);
    }
    case "/api/v1/turns": {
      const page: TurnsPage = { turns: TURNS.map((t) => forViewer(t, member)), nextBefore: null };
      return adminOnly(page);
    }
    case "/api/v1/approvals": {
      const page: ApprovalsPage = { approvals: approvals.map(rowOf) };
      return ok(page);
    }
    case "/api/v1/health": {
      const safe = params.get("safe") === "1";
      return adminOnly(safe ? { ...HEALTH, safeMode: true } : HEALTH);
    }
    case "/api/v1/budget":
      return adminOnly(BUDGET);
    case "/api/v1/evals":
      return adminOnly(EVALS);
    case "/api/v1/gaps":
      return adminOnly({ gaps: GAPS });
    case "/api/v1/plugins":
      return adminOnly(PLUGINS);
    case "/api/v1/proposals": {
      const page: ProposalsPage = {
        selfChange: "open",
        frozen: null,
        shut: null,
        loop: { promotionsLeft: 2, paused: null },
        trial: {
          kind: "running",
          proposalId: "prp_01KCC7M4",
          ...(PROPOSALS[1]?.trial as NonNullable<Proposal["trial"]>),
        },
        proposals: PROPOSALS,
      };
      return adminOnly(page);
    }
    case "/api/v1/changelog":
      return ok(
        member
          ? { ...CHANGELOG, changes: CHANGELOG.changes.map((c) => ({ ...c, revert: null })) }
          : CHANGELOG,
      );
    case "/api/v1/memory":
      if (params.get("memory") === "off") throw "not_found";
      return ok(member ? { role: "adult", pending: [], active: [MEMORY.active[0]] } : MEMORY);
    case "/ui/v1/catalog":
      return ok(CATALOG);
    default: {
      const turn = /^\/api\/v1\/turn\/([^/]+)$/.exec(path);
      if (turn?.[1]) {
        const t = TURNS.find((x) => x.id === decodeURIComponent(turn[1] ?? ""));
        if (!t) throw "not_found";
        return adminOnly(detail(t, member));
      }
      const one = /^\/api\/v1\/approvals\/([^/]+)$/.exec(path);
      if (one?.[1]) {
        const a = approvals.find((x) => x.id === decodeURIComponent(one[1] ?? ""));
        if (!a) throw "not_found";
        return ok(detailOf(a));
      }
      throw "not_found";
    }
  }
}

/** For tests: every route the fixture house serves, with a sample id where one is needed. */
export const FIXTURE_ROUTES = [
  "/api/v1/whoami",
  "/api/v1/home",
  "/api/v1/turns",
  `/api/v1/turn/${TURNS[0]?.id}`,
  "/api/v1/approvals",
  `/api/v1/approvals/${APPROVALS[0]?.id}`,
  "/api/v1/health",
  "/api/v1/budget",
  "/api/v1/evals",
  "/api/v1/gaps",
  "/api/v1/plugins",
  "/api/v1/proposals",
  "/api/v1/changelog",
  "/api/v1/memory",
] as const;
