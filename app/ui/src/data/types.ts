// Shapes of the core's `/api/v1/` JSON (camelCase), as the window reads them. They follow jarvis-core's viewer types
// (TurnRow, ApprovalView, HealthSnapshot, BudgetState, Manifest/Grant, Proposal); fields the window
// does not need are left out, and everything not certain to be present is optional, so an older or
// newer core still draws.

export type Principal = "owner" | "household" | "unknown" | "unattended";
export type Lane = "local" | "quick" | "deep";
export type TurnStatus = "ok" | "refused" | "degraded" | "error" | "abandoned";

export interface TurnTool {
  name: string;
  class?: string;
  tookMs?: number;
  outcome?: string;
  source?: string;
}

export interface Turn {
  traceId: string;
  tsStartMs: number;
  source: string;
  principal: Principal;
  lane: Lane;
  status: TurnStatus;
  room?: string | null;
  threadId?: string;
  firstSpeakableMs?: number | null;
  fullReplyMs?: number | null;
  costMicrousd?: number | null;
  winningModel?: string | null;
  hedge?: string;
  modelCalls?: number;
  toolCalls?: number;
  /** Absent when the words are private (H-05) or removed by retention. */
  transcript?: string | null;
  reply?: string | null;
  tools?: TurnTool[];
  /** Set by the core when the words are hidden from this person. */
  wordsPrivate?: boolean;
}

export interface Span {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  startMs: number;
  endMs: number;
  status: string;
  model?: string | null;
  tool?: string | null;
  attrs?: Record<string, unknown>;
}

export interface TurnsPage {
  turns: Turn[];
  nextBefore?: number | null;
}

export interface TurnDetail {
  turn: Turn;
  spans: Span[];
}

export interface RiskLine {
  id: string;
  /** Fixed text from the core's policy (ADR 0030). Shown verbatim, never rewritten here. */
  title?: string;
  detail?: string;
  severity?: "low" | "medium" | "high" | "critical";
}

export type ApprovalState = "pending" | "approved" | "declined" | "expired";

export interface Approval {
  id: string;
  level?: 1 | 2;
  kind: string;
  verb: string;
  targets: string[];
  summary: string;
  /** Risk ids, most serious first; or the same with their fixed text. */
  risks: (string | RiskLine)[];
  wantsCode?: boolean;
  /** What the action would call, for protected actions. */
  subject?: { action?: { kind?: string; domain?: string; service?: string; entityIds?: string[] } };
  requestedBy?: {
    principal?: { kind?: string; via?: string; deviceNote?: string; satelliteId?: string; name?: string };
    turnId?: string;
  };
  createdAt: string;
  expiresAt: string;
  state: ApprovalState;
  decidedBy?: { haUserId?: string; name?: string; channel?: "page" | "notification" } | null;
  decidedAt?: string;
  outcome?: string | null;
  /** Overall severity, if the core sends one. */
  severity?: string;
  uiRisk?: string;
}

export interface ApprovalsPage {
  approvals: Approval[];
}

export interface Health {
  imageTag?: string;
  integrationVersion?: string;
  budget?: { monthToDateMicroUsd: number; rung: number };
  safeMode: boolean;
  safeModeSince?: string | null;
  safeModeReason?: string | null;
  exposure?: { ok: boolean; checkedAtMs?: number };
  startupAudit?: { ok: boolean; notices: string[]; checkedAtMs?: number };
  lastSweepMs?: number;
  lastEvalRunMs?: number;
  disk?: { used: number; alertFraction: number };
  signals?: {
    lastRunMs?: number;
    overrides?: string;
    weeks?: { week: string; lane: string; turns: number; flagged: number; rates: Record<string, number> }[];
  };
  readyz?: { versions?: Record<string, string> };
  heartbeat?: { ageS?: number };
  selfChange?: { state: string; reason?: string | null };
}

export interface Budget {
  month: string;
  rung: number;
  totalMicroUsd: number;
  capMicroUsd: number;
  evalMicroUsd?: number;
  evalShareMax?: number;
  spendLimitHit?: boolean;
  rungFractions?: number[];
  byWork?: Record<string, number>;
  byModel?: Record<string, number>;
  daily?: { day: string; usd: number }[];
  projectedMonthEndUsd?: number;
  ladder?: { rung: number; at: string; quick: string; background: string }[];
}

export interface EvalRun {
  runId: string;
  tsIso?: string;
  trigger?: string;
  mode?: string;
  passed: number;
  failed: number;
  notScored?: number;
  judgeAgreement?: number;
  costMicrousd?: number;
  bySplit?: Record<string, { passed: number; failed: number }>;
  latency?: { firstSpeakableP50Ms?: number; firstSpeakableP95Ms?: number };
  failing?: { caseId: string; split: string; assistant?: string; critique?: string }[];
}

export interface Evals {
  run?: EvalRun;
  recentRuns?: EvalRun[];
  candidates?: { seq: number; tsIso?: string; proposedBy?: string; reason?: string; state?: string }[];
  weeklyLimit?: { accepted: number; limit: number };
}

export interface Gap {
  key: string;
  count: number;
  counted?: number;
  firstMs?: number;
  lastMs: number;
  latest?: string | null;
  missing: string;
  suggestedRung?: string;
  offer?: boolean;
}

export interface PluginTool {
  name: string;
  class?: string;
  effect?: string;
  audience?: string;
}

export interface Plugin {
  name: string;
  kind: string;
  version: string;
  commit?: string;
  origin?: string;
  status: "active" | "trial" | "quarantined" | "revoked" | string;
  host?: string;
  lastEvent?: { kind: string; at: string; why?: string };
  tools?: PluginTool[];
  permissions?: Record<string, unknown>;
  usage7d?: { calls: number; errors: number; p50Ms?: number };
  description?: string;
}

export interface PluginsPage {
  plugins: Plugin[];
}

export interface GateCheck {
  n: number;
  name: string;
  result: "pass" | "fail" | "not_run" | string;
  durationMs?: number;
}

export interface Proposal {
  id: string;
  title: string;
  state: string;
  tier?: number;
  rung?: number;
  attempt?: number;
  origin?: { kind: string; groupKey?: string; traceIds?: string[] };
  subject?: { kind: string; name: string; commit?: string };
  createdAt?: string;
  updatedAt?: string;
  expiresAt?: string;
  approvalIds?: string[];
  plan?: {
    summary?: string;
    tools?: { name: string; description?: string }[];
    acceptance?: string[];
    openQuestions?: string[];
    permissions?: Record<string, unknown>;
  };
  diffStat?: { files: number; insertions: number; deletions: number; paths?: string[] };
  gateReport?: {
    checks?: GateCheck[];
    golden?: { passedBefore: number; passedAfter: number; regressed: string[] };
    budgets?: { firstSpeakableDeltaPct?: number; costDeltaPct?: number; prefixTokensDelta?: number };
    reviewer?: { verdict?: string };
    evalCostUsd?: number;
    attemptHistory?: string;
  };
  trial?: { relevantTurns?: number; endsAt?: string; outcome?: string };
}

export interface ChangelogEntry {
  at: string;
  proposal?: string;
  title: string;
  outcome: string;
  tier?: number;
  note?: string;
}

export interface ProposalsPage {
  proposals: Proposal[];
  changelog: ChangelogEntry[];
}

export interface WhoAmI {
  /** Display name from Home Assistant, for the greeting. */
  name?: string | null;
  isOwner: boolean;
  /** Can decide approvals at all (the approver set, H-02). */
  approver?: boolean;
  /** The person's own simple/full preference from the core's people app (`uiMode`), if set. */
  uiMode?: "simple" | "full" | null;
}

export interface CatalogEntry {
  plugin: string;
  commit?: string;
  title: string;
  icon?: string;
  accent?: string;
  tile?: { size?: string[] } | null;
  screens?: { id: string; title: string }[];
  commands?: { title: string; tool?: string; field?: string }[];
}

export interface Catalog {
  vocabulary?: string;
  plugins: CatalogEntry[];
}
