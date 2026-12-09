import { describe, expect, it } from "vitest";
import type { ApprovalRow } from "../data/types";
import type { Line } from "../state/desk";
import { suggestions } from "./suggest";

const held = [{ id: "apr-1", verb: "Unlock", targets: ["Front Door"] }] as ApprovalRow[];
const lines: Line[] = [
  { id: 1, who: "you", text: "Lights off", at: 1, via: "typed" },
  { id: 2, who: "jarvis", text: "Done.", at: 2, via: "typed" },
  { id: 3, who: "you", text: "Lights off", at: 3, via: "voice" },
];

describe("summon suggestions", () => {
  it("offers to ask first, then matching pages", () => {
    const s = suggestions("budget", [], []);
    expect(s[0]).toMatchObject({ kind: "ask", text: "budget" });
    expect(s.find((x) => x.kind === "jump")?.path).toBe("/house");
  });

  it("with no query shows what waits and recent lines, without repeats", () => {
    const s = suggestions("", held, lines);
    expect(s.map((x) => x.kind)).toEqual(["jump", "approval", "recent"]);
    expect(s[1]?.approvalId).toBe("apr-1");
  });

  it("keeps simple mode to home and settings", () => {
    const s = suggestions("system", [], [], { simple: true });
    expect(s.filter((x) => x.kind === "jump")).toEqual([]);
    expect(suggestions("settings", [], [], { simple: true }).some((x) => x.path === "/settings")).toBe(true);
  });
});
