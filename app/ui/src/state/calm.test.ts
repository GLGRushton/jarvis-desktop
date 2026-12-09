// The calm owner pages' rules: one line each, the "all fine" summary, plain steps, the quiet state.

import { describe, expect, it } from "vitest";
import { holdLabel, isHoldKey } from "../components/Conversation";
import { BUDGET, HEALTH } from "../data/fixtures";
import type { ApprovalRow, Proposal, ProposalsPage, Span, Turn } from "../data/types";
import { activityLine } from "../pages/Activity";
import { needsLine } from "../pages/Approvals";
import { conversationsLine, whyPlain } from "../pages/Conversations";
import { jarvisLine, noticedLine, proposalName, stateWord, upgradeItems } from "../pages/Jarvis";
import { caption, failureText } from "./caption";
import { initialDesk, reduce } from "./desk";
import { checks, noticeWords, summary } from "./house";
import { plainSteps } from "./waterfall";

const turn = (over: Partial<Turn>): Turn => ({
  id: "t",
  startedMs: 0,
  source: "satellite",
  principal: "household",
  lane: "quick",
  status: "ok",
  firstSpeakableMs: null,
  fullReplyMs: null,
  costMicroUsd: null,
  ...over,
});

const approval = (verb: string, target: string, risk: ApprovalRow["risk"]): ApprovalRow => ({
  id: `${verb}-${target}`,
  kind: "protected-action",
  verb,
  targets: [target],
  risk,
  riskTitle: null,
  createdAt: "2026-12-08T19:40:00Z",
  expiresAt: "2026-12-08T19:44:00Z",
  state: "pending",
});

const health = { ...HEALTH, safeMode: false, startupAudit: { ok: true, notices: [] } };
const budget = { ...BUDGET, rung: 0, totalMicroUsd: 12_370_000, capMicroUsd: 100_000_000 };

const proposal = (over: Partial<Proposal>): Proposal => ({
  id: "p",
  title: null,
  state: "noticed",
  reason: null,
  held: null,
  tier: 1,
  rung: 5,
  subject: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  expiresAt: null,
  origin: { kind: "owner_request", turnId: "t" },
  noticed: null,
  waitingForPlanTap: false,
  plan: null,
  gate: null,
  trial: null,
  waitingApprovalIds: [],
  ...over,
});

const page = (proposals: Proposal[], over: Partial<ProposalsPage> = {}): ProposalsPage => ({
  selfChange: "open",
  frozen: null,
  shut: null,
  loop: null,
  trial: null,
  proposals,
  ...over,
});

describe("one line per page", () => {
  it("Needs you names how many and the most urgent", () => {
    expect(needsLine([], "sir")).toBe("Nothing needs you, sir.");
    expect(needsLine([approval("Unlock", "Front Door", "high")], null)).toBe(
      "One thing needs you: Unlock front door.",
    );
    expect(
      needsLine(
        [approval("Unlock", "Front Door", "high"), approval("Disarm", "House Alarm", "critical")],
        "sir",
      ),
    ).toBe("Two things need you, sir. The house alarm is the most urgent.");
  });

  it("Conversations and Activity say what went wrong, and nothing when all is well", () => {
    const ok = turn({});
    const bad = turn({ status: "error", said: "what's the pollen count today" });
    expect(conversationsLine([ok], "sir")).toBe("Everything today went through, sir.");
    expect(conversationsLine([ok, bad], "sir")).toBe("One reply went wrong today, sir. It is marked.");
    expect(activityLine([])).toBe("Nothing yet today.");
    expect(activityLine([ok, bad])).toBe("2 turns today. One didn't work: the pollen count today.");
    expect(activityLine([ok])).toBe("1 turn today. All of them worked.");
  });

  it("Jarvis says what is ready and what is on trial", () => {
    const at = Date.parse("2026-12-08T00:00:00Z");
    const trial = {
      id: "tr",
      subject: null,
      startedAt: "2026-12-05T00:00:00Z",
      endsAt: "2026-12-11T00:00:00Z",
      relevantTurns: 4,
      hardSignals: 0,
      extended: false,
    };
    const d = page([
      proposal({ id: "b", title: "conversions", state: "on_trial", trial }),
      proposal({ id: "a", title: "bins", state: "awaiting_approval" }),
      proposal({ id: "x", title: "old", state: "rejected" }),
    ]);
    expect(jarvisLine(d, "sir")).toBe("One upgrade is ready for you, sir, and one is on trial.");
    expect(jarvisLine(page([]), null)).toBe("Nothing waiting on you. I'm working as I am.");
    expect(jarvisLine(page([], { shut: "key_not_wrapped" }), null)).toContain("recovery contact");
    const undone = {
      id: "c:revert",
      proposalId: "c",
      entry: "revert",
      at: "2026-11-27T00:00:00Z",
      state: "reverted",
      reason: null,
      title: "pollen count",
      subject: null,
      revert: null,
    };
    const items = upgradeItems(d, [undone], [], at);
    expect(items.map((i) => [i.name, i.word.word])).toEqual([
      ["Bins", "Ready for your yes"],
      ["Conversions", "On trial, 3 days left"],
      ["Pollen count", "Undone, 27 Nov"],
    ]);
    expect(stateWord(proposal({ state: "noticed", waitingForPlanTap: true }), at).word).toBe("Ready to plan");
  });

  it("names a proposal from its title, its plan, or what was noticed", () => {
    expect(
      proposalName(proposal({ plan: { approvalId: "x", title: "bin day", name: "bins", summary: "" } })),
    ).toBe("Bin day");
    expect(
      proposalName(
        proposal({
          origin: { kind: "lesson", lessonId: "L" },
          noticed: "correction: bins go out on Tuesday",
        }),
      ),
    ).toBe("Bins go out on Tuesday");
    expect(noticedLine(proposal({ origin: { kind: "replan", proposalId: "q" } }), [], "sir")).toContain(
      "new one",
    );
  });
});

describe("house summary", () => {
  it("is silent when all is fine", () => {
    const s = summary(health, budget, true, "sir");
    expect(s.fine).toBe(true);
    expect(s.short).toBe("House, budget and Jarvis's health: all fine");
  });

  it("names one small thing, safe mode first, and a lost connection", () => {
    const notice = { ...health, startupAudit: { ok: false, notices: ["weather_entity not set"] } };
    expect(summary(notice, budget, true, "sir").line).toBe(
      "All quiet, sir. One small thing: weather entity not set.",
    );
    expect(summary({ ...notice, safeMode: true }, budget, true, null).short).toBe("Safe mode is on");
    expect(summary(health, budget, false, null).fine).toBe(false);
    expect(summary(health, { ...budget, rung: 1 }, true, null).fine).toBe(false);
    expect(checks(health, true).every((c) => c.ok)).toBe(true);
    expect(noticeWords("weather_entity not set").detail).toContain("will it rain");
  });
});

describe("plain steps and why", () => {
  const span = (name: string, status = "ok", extra: Partial<Span> = {}): Span => ({
    name,
    offsetMs: 0,
    tookMs: 10,
    status,
    errorType: null,
    model: null,
    tool: null,
    attrs: null,
    ...extra,
  });

  it("turns spans into plain words, skipping the root", () => {
    const steps = plainSteps([
      span("invoke_agent jarvis"),
      span("chat claude", "cancelled"),
      span("execute_tool media__continue_book", "ok", { tool: "media__continue_book" }),
      span("jarvis.approval"),
      span("jarvis.actuation", "error"),
    ]);
    expect(steps.map((s) => [s.text, s.status])).toEqual([
      ["A second model was asked too, and stopped once the first answered", "cancelled"],
      ["Used continue book", "ok"],
      ["Asked for a yes", "ok"],
      ["The house didn't change", "error"],
    ]);
  });

  it("explains a turn in one sentence", () => {
    expect(whyPlain(turn({ lane: "local" }))).toContain("no model was needed");
    expect(whyPlain(turn({ status: "error" }))).toContain("didn't work");
  });
});

describe("mute, do not disturb and hold to talk", () => {
  it("follows the shell's quiet event", () => {
    const s = reduce(initialDesk, { type: "quiet", muted: true, doNotDisturb: false });
    expect(s.muted).toBe(true);
    expect(reduce(s, { type: "quiet", muted: true, doNotDisturb: false })).toBe(s);
    expect(reduce(s, { type: "quiet", muted: false, doNotDisturb: true })).toMatchObject({
      muted: false,
      doNotDisturb: true,
    });
  });

  it("labels the hold honestly and ignores key repeat", () => {
    expect(holdLabel("idle", false, false)).toBe("Hold to talk");
    expect(holdLabel("listening", false, true)).toBe("Listening… let go to send");
    expect(holdLabel("idle", true, false)).toBe("Muted");
    expect(isHoldKey({ key: " " })).toBe(true);
    expect(isHoldKey({ key: " ", repeat: true })).toBe(false);
    expect(isHoldKey({ key: "a" })).toBe(false);
  });

  it("tells a hold from the toggle while listening, and says why a muted press did nothing", () => {
    const input = {
      status: "connected" as const,
      voice: "listening" as const,
      wake: "off" as const,
      muted: false,
      safeMode: false,
      held: null,
      lines: [],
      hotkey: "Ctrl+Alt+Space",
      now: 0,
      address: null,
    };
    expect(caption({ ...input, holding: true }).caption).toBe("Go ahead. Let go to send.");
    expect(caption(input).caption).toBe("Go ahead. Press again to send.");
    expect(caption({ ...input, voice: "idle" }).caption).toBe(
      "Press Ctrl Alt Space to talk, press again to send. Or type below.",
    );
    expect(failureText("muted")).toContain("muted");
  });
});
