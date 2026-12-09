import { describe, expect, it } from "vitest";
import { APPROVAL_FIXTURES as APPROVALS, FIXTURE_NOW } from "../data/fixtures";
import type { Span, Turn } from "../data/types";
import { STEPS, stepOf } from "../pages/Jarvis";
import { addressOk, cleanThumbprint } from "../pages/Settings";
import { decided, fractionLeft, leftMs, pendingNow, severityOf, titleOf, whoAsked } from "./approvals";
import { type CaptionInput, caption, failureText, REPLY_LINGER_MS } from "./caption";
import { type DeskEvent, type DeskState, initialDesk, MAX_LINES, reduce, Store } from "./desk";
import { resolveMode } from "./prefs";
import { parseRoute } from "./route";
import { kindOf, percentiles, waterfall } from "./waterfall";

const run = (events: DeskEvent[], from: DeskState = initialDesk) => events.reduce(reduce, from);

describe("desk reducer", () => {
  it("shows a typed line once, even when the shell echoes it as heard", () => {
    const s = run([
      { type: "typed", text: "Lights off", at: 1 },
      { type: "turn", turn: { kind: "heard", text: "Lights off " }, at: 2 },
      { type: "turn", turn: { kind: "reply", text: "Done." }, at: 3 },
    ]);
    expect(s.lines.map((l) => [l.who, l.text, l.via])).toEqual([
      ["you", "Lights off", "typed"],
      ["jarvis", "Done.", "typed"],
    ]);
    expect(s.typedPending).toBeNull();
  });

  it("records spoken turns and failures", () => {
    const s = run([
      { type: "turn", turn: { kind: "heard", text: "What time is it" }, at: 1 },
      { type: "turn", turn: { kind: "failed", code: "timeout" }, at: 2 },
    ]);
    expect(s.lines.map((l) => [l.who, l.via])).toEqual([
      ["you", "voice"],
      ["failed", "voice"],
    ]);
  });

  it("keeps at most MAX_LINES and ignores an unknown voice phase", () => {
    const many = Array.from(
      { length: MAX_LINES + 5 },
      (_, i): DeskEvent => ({
        type: "turn",
        turn: { kind: "heard", text: `line ${i}` },
        at: i,
      }),
    );
    const s = run(many);
    expect(s.lines).toHaveLength(MAX_LINES);
    expect(s.lines[0]?.text).toBe("line 5");
    expect(reduce(s, { type: "voice", phase: "singing" as never, at: 1 })).toBe(s);
  });

  it("tracks status, voice, wake, update, mute and do not disturb", () => {
    const s = run([
      { type: "status", status: "connected" },
      { type: "voice", phase: "listening", at: 9 },
      { type: "wake", wake: "listening" },
      { type: "update", update: { kind: "available", version: "0.2.0" } },
      { type: "muted", on: true },
      { type: "do_not_disturb", on: true },
    ]);
    expect(s).toMatchObject({
      status: "connected",
      voice: "listening",
      voiceAt: 9,
      wake: "listening",
      muted: true,
    });
    expect(s.doNotDisturb).toBe(true);
    expect(reduce(s, { type: "update_dismissed" }).update).toBeNull();
  });

  it("store notifies only on change", () => {
    const store = new Store(initialDesk, reduce);
    let n = 0;
    store.subscribe(() => {
      n += 1;
    });
    store.dispatch({ type: "voice", phase: "nope" as never, at: 0 });
    store.dispatch({ type: "muted", on: true });
    expect(n).toBe(1);
  });
});

describe("caption", () => {
  const base: CaptionInput = {
    status: "connected",
    voice: "idle",
    wake: "off",
    muted: false,
    safeMode: false,
    held: null,
    lines: [],
    hotkey: "Ctrl+Alt+J",
    now: 100_000,
    address: "sir",
  };

  it("follows the voice phase first", () => {
    expect(caption({ ...base, voice: "listening", status: "unreachable" }).state).toBe("listening");
    const lines = [{ id: 1, who: "jarvis" as const, text: "It's seven.", at: 1, via: "voice" as const }];
    expect(caption({ ...base, voice: "speaking", lines })).toMatchObject({
      state: "speaking",
      caption: "It's seven.",
      spoken: true,
    });
  });

  it("shows a connection problem as an error with words", () => {
    const c = caption({ ...base, status: "certificate_refused" });
    expect(c.state).toBe("error");
    expect(c.label).toMatch(/turned this PC away/);
  });

  it("lets a reply linger, then falls back to the hint", () => {
    const lines = [{ id: 1, who: "jarvis" as const, text: "Done.", at: 90_000, via: "voice" as const }];
    expect(caption({ ...base, lines }).caption).toBe("Done.");
    expect(caption({ ...base, lines, now: 90_000 + REPLY_LINGER_MS + 1 }).caption).toMatch(/Ctrl Alt J/);
  });

  it("shows held, safe and muted states", () => {
    expect(caption({ ...base, held: { summary: "Unlock: Front Door" } }).state).toBe("held");
    expect(caption({ ...base, safeMode: true }).state).toBe("safe");
    expect(caption({ ...base, muted: true }).state).toBe("muted");
  });

  it("words failures plainly", () => {
    expect(failureText("timeout")).toMatch(/too long/);
    expect(failureText("whatever")).toBe("That didn't go through.");
  });
});

describe("mode", () => {
  const who = (isOwner: boolean, uiMode: "full" | "simple" | null = null) => ({
    name: "Sam",
    isOwner,
    approver: true,
    uiMode,
  });
  it("defaults to simple for someone who is not the owner, full otherwise", () => {
    expect(resolveMode("auto", who(false))).toBe("simple");
    expect(resolveMode("auto", who(true))).toBe("full");
    expect(resolveMode("auto", undefined)).toBe("full");
    expect(resolveMode("auto", who(true, "simple"))).toBe("simple");
  });
  it("lets the setting win", () => {
    expect(resolveMode("full", who(false))).toBe("full");
    expect(resolveMode("simple", who(true))).toBe("simple");
  });
});

describe("approvals", () => {
  const list = APPROVALS.map((a) => a.row);
  const now = FIXTURE_NOW;

  it("orders pending by soonest expiry and moves expired ones to decided", () => {
    const p = pendingNow(list, now);
    expect(p.length).toBeGreaterThan(0);
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      if (a && b) expect(leftMs(b, now)).toBeGreaterThanOrEqual(leftMs(a, now));
    }
    const later = now + 365 * 86_400_000;
    expect(pendingNow(list, later)).toEqual([]);
    expect(decided(list, later).every((a) => a.state !== "pending")).toBe(true);
  });

  it("gives a severity, a share of time left and who asked", () => {
    for (const { detail } of APPROVALS) expect(whoAsked(detail).length).toBeGreaterThan(0);
    expect(whoAsked({ askedBy: { kind: "unknown", via: "satellite" } })).toBe(
      "An unknown voice, on a house speaker",
    );
    expect(titleOf({ verb: "Unlock", targets: ["Front Door"] })).toBe("Unlock front door");
    expect(titleOf({ verb: "Install", targets: ["Bins"], kind: "plugin-install" })).toBe("Install: Bins");
    expect(titleOf({ verb: "Turn on", targets: ["Sam's Lamp"] })).toBe("Turn on Sam's lamp");
    for (const a of list) {
      expect(["low", "medium", "high", "critical", "self"]).toContain(severityOf(a));
      const f = fractionLeft(a, now);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
  });
});

describe("waterfall", () => {
  const span = (name: string, offsetMs: number, tookMs: number): Span => ({
    name,
    offsetMs,
    tookMs,
    status: "ok",
    errorType: null,
    model: null,
    tool: null,
    attrs: null,
  });

  it("puts the turn first and everything else under it, by start time, leaving bookkeeping out", () => {
    const { bars, totalMs } = waterfall([
      span("execute_tool light.turn_off", 400, 200),
      span("invoke_agent jarvis", 0, 1000),
      span("chat", 10, 290),
      span("jarvis.content", 0, 0),
      span("jarvis.policy check", 20, 10),
    ]);
    expect(totalMs).toBe(1000);
    expect(bars.map((b) => [b.span.name, b.depth, b.kind])).toEqual([
      ["invoke_agent jarvis", 0, "root"],
      ["chat", 1, "model"],
      ["jarvis.policy check", 1, "policy"],
      ["execute_tool light.turn_off", 1, "tool"],
    ]);
    expect(bars[3]?.left).toBeCloseTo(0.4);
    expect(bars[3]?.width).toBeCloseTo(0.2);
  });

  it("names kinds and works out percentiles", () => {
    expect(kindOf("jarvis.actuation call")).toBe("house");
    expect(kindOf("something")).toBe("other");
    const turns = [100, 200, 300, 400].map((ms) => ({ firstSpeakableMs: ms }) as Turn);
    expect(percentiles(turns)).toEqual({ p50: 200, p95: 400 });
    expect(percentiles([])).toEqual({ p50: null, p95: null });
  });
});

describe("settings checks", () => {
  it("cleans a thumbprint", () => {
    const hex = "ab:cd ".repeat(10).trim();
    expect(cleanThumbprint(hex)).toEqual({ value: "ABCD".repeat(10), ok: true });
    expect(cleanThumbprint("")).toEqual({ value: null, ok: true });
    expect(cleanThumbprint("xyz").ok).toBe(false);
  });
  it("accepts only http and https addresses", () => {
    expect(addressOk("https://ha.example.org")).toBe(true);
    expect(addressOk("http://192.0.2.10:8123")).toBe(true);
    expect(addressOk("")).toBe(true);
    expect(addressOk("ftp://example.org")).toBe(false);
    expect(addressOk("not a url")).toBe(false);
  });
});

describe("routing and upgrades", () => {
  it("parses hash routes for each surface", () => {
    expect(parseRoute("#/approvals/apr-1")).toMatchObject({
      surface: "main",
      page: "approvals",
      param: "apr-1",
    });
    expect(parseRoute("#/pill").surface).toBe("pill");
    expect(parseRoute("#/summon").surface).toBe("summon");
    expect(parseRoute("#/flyout").surface).toBe("flyout");
    expect(parseRoute("").page).toBe("home");
  });
  it("keeps the first-pass paths working: toasts open /upgrades/<id>", () => {
    expect(parseRoute("#/upgrades/prp_1")).toMatchObject({ page: "jarvis", tab: "upgrades", param: "prp_1" });
    expect(parseRoute("#/plugins")).toMatchObject({ page: "jarvis", tab: "skills", param: null });
    expect(parseRoute("#/memory")).toMatchObject({ page: "jarvis", tab: "memory" });
    expect(parseRoute("#/system")).toMatchObject({ page: "house", tab: null });
    expect(parseRoute("#/jarvis")).toMatchObject({ page: "jarvis", tab: "upgrades", param: null });
    expect(parseRoute("#/jarvis/skills/pollen")).toMatchObject({
      page: "jarvis",
      tab: "skills",
      param: "pollen",
    });
    expect(parseRoute("#/activity/t1?voice=listening")).toMatchObject({ page: "activity", param: "t1" });
    expect(parseRoute("#/nowhere").page).toBe("home");
  });
  it("places a proposal on the four owner steps", () => {
    expect(stepOf("noticed")).toBe(-1);
    expect(stepOf("planning")).toBe(0);
    expect(stepOf("gating")).toBe(2);
    expect(STEPS[stepOf("awaiting_approval")]).toBe("Ready");
    expect(STEPS[stepOf("on_trial")]).toBe("Ready");
  });
});
