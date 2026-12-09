// The core's `/api/v1/` JSON (camelCase), exactly as jarvis-core's `src/viewer/json/*.ts` builds
// it. These are the wire shapes, not a model of our own: `wire.test.ts` runs samples the core's own
// builders produced (`wire-samples/`) and the fixture house through the same checks, so a field
// the core does not send cannot creep back in. Optional (`?`) means the core leaves it out for
// some people or some versions; `| null` means the core sends null.

export type Principal = "owner" | "household" | "unknown" | "unattended";
export type Lane = "local" | "quick" | "deep" | "ui" | "none";
export type TurnStatus = "ok" | "refused" | "degraded" | "error" | "abandoned";

/** One row of `GET /api/v1/turns` (core `json/turns.ts`). */
export interface Turn {
  id: string;
  startedMs: number;
  lane: Lane | string;
  status: TurnStatus | string;
  /** `satellite`, `ha_session` (typed or spoken through Home Assistant), `ui`, … */
  source: string;
  principal: Principal | string;
  firstSpeakableMs: number | null;
  fullReplyMs: number | null;
  costMicroUsd: number | null;
  /** Home Assistant area id (`living_room`), or null. Since core 2026.12.9 (PR 204). */
  room?: string | null;
  /** What was said and answered, where this person may read the turn's page (PR 204). */
  said?: string | null;
  reply?: string | null;
  /** True when the turn's words are not this person's to read: draw a locked "private" row. */
  wordsPrivate?: boolean;
}

export interface TurnsPage {
  turns: Turn[];
  nextBefore: number | null;
}

/** One span of `GET /api/v1/turn/<id>`: offsets from the turn's start. */
export interface Span {
  name: string;
  offsetMs: number;
  tookMs: number;
  status: string;
  errorType: string | null;
  model: string | null;
  tool: string | null;
  /** The span's attributes as a JSON string; null where the words are private. */
  attrs: string | null;
}

/** `GET /api/v1/turn/<id>`. */
export interface TurnDetail {
  id: string;
  startedMs: number;
  lane: string;
  status: string;
  source: string;
  principal: string;
  band: string | null;
  room: string | null;
  thread: string | null;
  route: string | null;
  rung: number | null;
  hedge: string | null;
  winner: string | null;
  firstTokenMs: number | null;
  firstSpeakableMs: number | null;
  fullReplyMs: number | null;
  modelCalls: number | null;
  toolCalls: number | null;
  costMicroUsd: number | null;
  coreVersion: string;
  contentVisible: boolean;
  contentRemoved: boolean;
  spans: Span[];
  /** The content blobs, in span order; `span` is the span's name (`jarvis.content`). */
  content: { span: string; text: string | null }[];
}

export type ApprovalState = "pending" | "approved" | "declined" | "expired" | string;
export type Severity = "low" | "medium" | "high" | "critical";
/**
 * `protected-action`, `plugin-install`, `permission-change`, `secret-entry`, `behaviour-change`,
 * `safe-mode-exit`, `core-proposal`, `plugin-grant`, `plugin-upgrade`, `memory-erase`,
 * `upgrade-plan`.
 */
export type ApprovalKind = string;

/** One row of `GET /api/v1/approvals` (core PR 203 added kind, expiresAt, risk, riskTitle). */
export interface ApprovalRow {
  id: string;
  verb: string;
  targets: string[];
  state: ApprovalState;
  createdAt: string;
  kind?: ApprovalKind;
  expiresAt?: string;
  /** The most serious risk, as the approval page draws it; null for plugin and plan approvals. */
  risk?: Severity | null;
  riskTitle?: string | null;
}

export interface ApprovalsPage {
  approvals: ApprovalRow[];
}

/** `GET /api/v1/approvals/<id>`. */
export interface ApprovalDetail {
  id: string;
  kind?: ApprovalKind;
  verb: string;
  targets: string[];
  /** Fixed sentences from the core's policy (ADR 0030), most serious first. Shown verbatim. */
  risks: { title: string; detail: string }[];
  state: ApprovalState;
  askedBy: { kind: string; via: string };
  createdAt: string;
  expiresAt: string;
  outcome: string | null;
  /** The administrator's trace link; null for anyone else. */
  turnId: string | null;
  mayDecide: boolean;
  wantsCode: boolean;
}

/** `GET /api/v1/health` (administrators). */
export interface Health {
  imageTag: string;
  integrationVersion: string | null;
  budget: { monthToDateMicroUsd: number; rung: number };
  safeMode: boolean;
  exposure: { ok: boolean; checkedAtMs?: number } | null;
  startupAudit: { ok: boolean; notices: string[]; checkedAtMs?: number } | null;
  lastSweepMs: number | null;
  lastEvalRunMs: number | null;
  disk: { used: number; alertFraction: number } | null;
  signals: {
    lastRunMs?: number;
    overrides?: string;
    detectors?: string[];
    weeks?: { week: string; lane: string; turns: number; flagged: number; rates: Record<string, number> }[];
  } | null;
  nowMs: number;
}

/** `GET /api/v1/budget` (administrators). */
export interface Budget {
  month: string;
  rung: number;
  capMicroUsd: number;
  totalMicroUsd: number;
  byLane: Record<string, number>;
  spendLimitHit: boolean;
  /** The next rung of the ladder, or null at the top. */
  next: { rung: number; atMicroUsd: number; remainingMicroUsd: number; effect: string } | null;
}

export interface EvalRun {
  id: string;
  atMs: number;
  trigger: string;
  mode: string;
  coreVersion: string;
  costMicroUsd: number | null;
  passed: number;
  failed: number;
  notScored: number;
}

/** `GET /api/v1/evals`: the last runs, newest first. */
export interface Evals {
  runs: EvalRun[];
}

export interface Gap {
  key: string;
  count: number;
  counted?: number;
  firstMs?: number;
  lastMs: number;
  latest?: string | null;
  missing: string;
  suggestedRung?: string | null;
  offer?: boolean;
}

/** `GET /api/v1/home`: the facts behind Home's status line. Locks and people are the owner's. */
export interface HomeFacts {
  temperature: { value: number; unit: string | null; where: "inside" | "outside" } | null;
  locks?: { total: number; notLocked: number; unknown: number };
  memory?: true;
  guest?: true;
  people?: { count: number | null; occupied: boolean } | null;
}

/** `GET /api/v1/memory`: the signed-in person's own facts (404 while memory is off). */
export interface MemoryPage {
  role: string;
  pending: MemoryFact[];
  active: MemoryFact[];
}

export interface MemoryFact {
  id: string;
  text: string;
  kind: string;
  learnt: string;
}

export type ProposalState = string;

export interface Gate {
  reportId: string;
  outcome: string;
  attempt: number;
  checksPassed: number;
  checksFailed: number;
  checksTotal: number;
  goldenBefore: number;
  goldenAfter: number;
  regressed: number;
  fixed: number;
  reviewer: string | null;
}

export interface Trial {
  id: string;
  subject: { kind: string; name: string; commit?: string } | null;
  startedAt: string;
  endsAt: string;
  relevantTurns: number;
  hardSignals: number;
  extended: boolean;
}

/** One proposal of `GET /api/v1/proposals` (core PR 203). */
export interface Proposal {
  id: string;
  title: string | null;
  state: ProposalState;
  reason: string | null;
  held: unknown;
  tier: number | null;
  rung: number | null;
  subject: { kind: string; name: string; commit?: string } | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  origin: { kind: string; [k: string]: unknown };
  /** "What I noticed": the words of the gap or lesson that started it. */
  noticed: string | null;
  waitingForPlanTap: boolean;
  plan: { approvalId: string; title: string; name: string; summary: string } | null;
  gate: Gate | null;
  trial: Trial | null;
  waitingApprovalIds: string[];
}

export interface ProposalsPage {
  selfChange: string;
  frozen: { reasons: string[]; since: string } | null;
  /** Why self-change is shut (`key_not_wrapped`); then the lists are empty. */
  shut: string | null;
  loop: { promotionsLeft: number; paused: unknown } | null;
  trial: ({ kind: "running"; proposalId: string } & Trial) | { kind: string; [k: string]: unknown } | null;
  proposals: Proposal[];
}

/** One row of `GET /api/v1/changelog`. */
export interface Change {
  id: string;
  proposalId: string;
  entry: "proposal" | "revert" | string;
  at: string;
  /** kept, reverted, rejected, declined, blocked, expired */
  state: string;
  reason: string | null;
  title: string | null;
  subject: { kind: string; name: string } | null;
  /** The owner's Undo: whether it can be undone; null for anyone else. */
  revert: { can: boolean; why?: string } | null;
}

export interface ChangelogPage {
  kept: number;
  changes: Change[];
}

/** `GET /api/v1/plugins` (owner only). */
export interface PluginsPage {
  canFetch: boolean;
  running: {
    plugin: string;
    commit: string;
    screens: boolean;
    status: "active" | "trial" | "quarantined" | string;
    tools: string[];
    upgradeWaiting: { approvalId: string; commit: string } | null;
  }[];
  waiting: {
    approvalId: string;
    kind: "new" | "upgrade" | string;
    plugin: string;
    commit: string;
    previous: string | null;
    tools: string[];
    expiresAt: string;
  }[];
}

/** `GET /api/v1/whoami`. */
export interface WhoAmI {
  isOwner: boolean;
  /** Display name, or null (the core does not know it yet). */
  name: string | null;
  uiMode: "simple" | "full" | null;
}

export interface CatalogEntry {
  plugin: string;
  commit?: string;
  title: string;
  icon?: string;
  accent?: string;
  tile?: { url?: string; size?: string[] } | null;
  glance?: { url?: string; kind?: string } | null;
  screens?: { id: string; title: string; url?: string; desktop?: unknown; modes?: string[] }[];
  commands?: { title: string; tool?: string; field?: string }[];
}

export interface Catalog {
  vocabulary?: string;
  mode?: string;
  role?: string;
  plugins: CatalogEntry[];
}
