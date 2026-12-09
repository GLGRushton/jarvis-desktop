import { describe, expect, it } from "vitest";
import type { Span, Turn, TurnDetail } from "../data/types";
import { failed, PAUSE_MS, placeWord, roomName, threadOf, threads, toolsOf, whoWord, wordsOf } from "./turns";

const turn = (id: string, startedMs: number, over: Partial<Turn> = {}): Turn => ({
  id,
  startedMs,
  lane: "quick",
  status: "ok",
  source: "satellite",
  principal: "owner",
  firstSpeakableMs: null,
  fullReplyMs: null,
  costMicroUsd: null,
  room: "kitchen",
  said: `said ${id}`,
  reply: null,
  ...over,
});

const span = (
  name: string,
  attrs: Record<string, unknown> | null = null,
  over: Partial<Span> = {},
): Span => ({
  name,
  offsetMs: 0,
  tookMs: 1,
  status: "ok",
  errorType: null,
  model: null,
  tool: null,
  attrs: attrs === null ? null : JSON.stringify(attrs),
  ...over,
});

describe("turns as people read them", () => {
  it("says who, where and whether it worked", () => {
    expect(whoWord({ principal: "owner" })).toBe("You");
    expect(whoWord({ principal: "unknown" })).toBe("Unknown voice");
    expect(roomName("living_room")).toBe("Living room");
    expect(placeWord({ room: null, source: "ha_session" })).toBe("App");
    expect(placeWord({ room: "kitchen", source: "satellite" })).toBe("Kitchen");
    expect(failed({ status: "error" })).toBe(true);
    expect(failed({ status: "degraded" })).toBe(false);
  });

  it("gathers turns from one place into a conversation until a long pause", () => {
    const h = 3_600_000;
    const list = threads([
      turn("a", 10 * h),
      turn("b", 10 * h + 60_000),
      turn("c", 10 * h + 60_000 + PAUSE_MS + 1),
      turn("d", 10 * h + 120_000, { room: "office" }),
    ]);
    expect(list.map((t) => t.turns.map((x) => x.id))).toEqual([["c"], ["d"], ["a", "b"]]);
    expect(list[2]?.title).toMatch(/in the kitchen$/);
    expect(list[0]?.title).toBe("said c");
    expect(threadOf(list, "b")?.id).toBe("a");
    expect(threadOf(list, null)).toBeUndefined();
  });

  it("keeps a private turn on its own", () => {
    const list = threads([
      turn("a", 0),
      turn("b", 1000, { wordsPrivate: true, said: null, principal: "household" }),
    ]);
    expect(list).toHaveLength(2);
    expect(list.find((t) => t.id === "b")?.title).toBe("Household's words are private");
  });

  it("reads tools and words from a turn's page", () => {
    const d: Pick<TurnDetail, "spans" | "content" | "contentVisible"> = {
      contentVisible: true,
      spans: [
        span("invoke_agent jarvis"),
        span("jarvis.content", { "jarvis.content.kind": "transcript" }),
        span("execute_tool light.turn_off", null, { tool: "light.turn_off" }),
        span("execute_tool light.turn_off"),
        span("jarvis.content", { "jarvis.content.kind": "reply" }),
      ],
      content: [
        { span: "jarvis.content", text: "lights off" },
        { span: "jarvis.content", text: "Done." },
      ],
    };
    expect(toolsOf(d)).toEqual(["light.turn_off"]);
    expect(wordsOf(d)).toEqual({ said: "lights off", reply: "Done." });
    expect(wordsOf({ ...d, contentVisible: false })).toEqual({ said: null, reply: null });
  });
});
