// The calm owner pages' rules: one line each, the "all fine" summary, plain steps, the quiet state.

import { describe, expect, it } from "vitest";
import { holdLabel, isHoldKey } from "../components/Conversation";
import type { Approval, Budget, Health, Span, Turn } from "../data/types";
import { activityLine } from "../pages/Activity";
import { needsLine } from "../pages/Approvals";
import { conversationsLine, whyPlain } from "../pages/Conversations";
import { jarvisLine, stateWord, upgradeItems } from "../pages/Jarvis";
import { caption, failureText } from "./caption";
import { initialDesk, reduce } from "./desk";
import { checks, noticeWords, summary } from "./house";
import { plainSteps } from "./waterfall";

const turn = (over: Partial<Turn>): Turn => ({
  trace_id: "t",
  ts_start_ms: 0,
  source: "satellite",
  principal: "household",
  lane: "quick",
  status: "ok",
  ...over,
});

const approval = (summary: string, severity: string): Approval => ({
  id: summary,
  kind: "protected-action",
  verb: "",
  targets: [],
  summary,
  risks: [],
  severity,
  createdAt: "2026-12-08T19:40:00Z",
  expiresAt: "2026-12-08T19:44:00Z",
  state: "pending",
});

const health: Health = {
  safeMode: false,
  exposure: { ok: true },
  startupAudit: { ok: true, notices: [] },
  disk: { used: 0.4, alertFraction: 0.8 },
};
const budget: Budget = { month: "2026-12", rung: 0, totalMicroUsd: 12_370_000, capMicroUsd: 100_000_000 };

describe("one line per page", () => {
  it("Needs you names how many and the most urgent", () => {
    expect(needsLine([], "sir")).toBe("Nothing needs you, sir.");
    expect(needsLine([approval("Unlock: Front Door", "high")], null)).toBe(
      "One thing needs you: unlock: front door.",
    );
    expect(
      needsLine([approval("Unlock: Front Door", "high"), approval("Disarm: House Alarm", "critical")], "sir"),
    ).toBe("Two things need you, sir. Disarm: House Alarm is the most urgent.");
  });

  it("Conversations and Activity say what went wrong, and nothing when all is well", () => {
    const ok = turn({});
    const bad = turn({ status: "error", transcript: "what's the pollen count today" });
    expect(conversationsLine([ok], "sir")).toBe("Everything today went through, sir.");
    expect(conversationsLine([ok, bad], "sir")).toBe("One reply went wrong today, sir. It is marked.");
    expect(activityLine([])).toBe("Nothing yet today.");
    expect(activityLine([ok, bad])).toBe("2 turns today. One didn't work: the pollen count today.");
    expect(activityLine([ok])).toBe("1 turn today. All of them worked.");
  });

  it("Jarvis says what is ready and what is on trial", () => {
    const d = {
      proposals: [
        { id: "a", title: "bins", state: "awaiting_approval" },
        { id: "b", title: "conversions", state: "on_trial" },
      ],
      changelog: [{ at: "2026-11-27T00:00:00Z", title: "pollen count", outcome: "reverted" }],
    };
    expect(jarvisLine(d, "sir")).toBe("One upgrade is ready for you, sir, and one is on trial.");
    expect(jarvisLine({ proposals: [], changelog: [] }, null)).toBe(
      "Nothing waiting on you. I'm working as I am.",
    );
    const items = upgradeItems(d, [], Date.parse("2026-12-08T00:00:00Z"));
    expect(items.map((i) => i.word.word)).toEqual(["Ready for your yes", "On trial", "Undone, 27 Nov"]);
    expect(
      stateWord(
        { state: "on_trial", trial: { endsAt: "2026-12-11T00:00:00Z" } },
        Date.parse("2026-12-08T00:00:00Z"),
      ).word,
    ).toBe("On trial, 3 days left");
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
    span_id: name,
    parent_span_id: null,
    name,
    start_ms: 0,
    end_ms: 10,
    status,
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
