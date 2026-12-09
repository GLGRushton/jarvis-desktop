import { describe, expect, it, vi } from "vitest";
import { safePath } from "../../vendor/jarvis-view/web/view/safe.ts";
import type { TapBody } from "../shell/commands";
import raw from "./fixtures/plugins.json";
import { createHost, type HostParts, IMAGE_MARK, imageRoute, outcomeOf, tapKey } from "./host";

const C = raw._meta.commit;
const SCREEN = `/ui/v1/view/shopping/${C}/list`;
const REF = raw._meta.ref;

function rig(over: Partial<HostParts> = {}) {
  const taps: TapBody[] = [];
  const reads: string[] = [];
  const parts: HostParts = {
    read: async (route) => {
      reads.push(route);
      return raw.idle["shopping.item"].body;
    },
    tap: async (t) => {
      taps.push(t);
      return { result: "done", toast: "Ticked" };
    },
    key: () => "test-key-0001",
    now: () => 0,
    screenUrl: SCREEN,
    ...over,
  };
  return { host: createHost(parts), taps, reads };
}

describe("a tap", () => {
  it("posts the core's reference unchanged, with a fresh key and the typed value", async () => {
    const { host, taps } = rig();
    const action = { call: "ui_act", label: "Tick Lemons", optimistic: "check" as const, ref: REF };
    expect(await host.act(action, true)).toEqual({ ok: true, result: { toast: "Ticked" } });
    expect(await host.act(action)).toEqual({ ok: true, result: { toast: "Ticked" } });
    expect(taps).toEqual([
      { ref: REF, key: "test-key-0001", value: true },
      { ref: REF, key: "test-key-0001" },
    ]);
  });

  it("is refused without a reference, and a failure is a value, never a throw", async () => {
    const { host, taps } = rig({
      tap: async () => {
        throw "not_allowed";
      },
    });
    expect(await host.act({ call: "ui_act" })).toEqual({ ok: false });
    expect(await host.act({ call: "ui_act", ref: "" })).toEqual({ ok: false });
    expect(taps).toEqual([]);
    expect(await host.act({ call: "ui_act", ref: REF })).toEqual({ ok: false });
  });

  it("reads the core's answer as its own page does", () => {
    const undo = { call: "ui_act", ref: REF };
    expect(outcomeOf({ result: "done", toast: "Added", undo })).toEqual({
      ok: true,
      result: { toast: "Added", undo },
    });
    expect(outcomeOf({ result: "done" })).toEqual({ ok: true, result: {} });
    expect(outcomeOf({ result: "approval", approval: "apr_1" })).toEqual({ ok: true, result: {} });
    expect(outcomeOf({ result: "practice" })).toEqual({ ok: true, result: {} });
    for (const r of ["refused", "failed", "unconfirmed"])
      expect(outcomeOf({ result: r })).toEqual({ ok: false });
    expect(outcomeOf(null)).toEqual({ ok: false });
    expect(outcomeOf({ result: "done", undo: { open: "x" } })).toEqual({ ok: true, result: {} });
  });

  it("makes a fresh key each time, of the characters the core accepts", () => {
    const a = tapKey();
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(tapKey()).not.toBe(a);
  });
});

describe("a sub-view", () => {
  it("is a sibling of the screen, with its parameters, read from its envelope", async () => {
    const { host, reads } = rig();
    const got = await host.open({ open: "item", present: "sheet", params: { item: "Oat milk" } });
    expect(got.ok).toBe(true);
    expect(reads).toEqual([
      `/ui/v1/view/shopping/${C}/item?params=${encodeURIComponent('{"item":"Oat milk"}')}`,
    ]);
  });

  it("is refused for an odd name, a tile with no screen, or an error envelope", async () => {
    expect(await rig().host.open({ open: "../catalog", present: "page" })).toEqual({ ok: false });
    expect(await rig({ screenUrl: null }).host.open({ open: "item", present: "page" })).toEqual({
      ok: false,
    });
    const failed = rig({ read: async () => raw.idle["shopping.staples"].body });
    expect(await failed.host.open({ open: "staples", present: "page" })).toEqual({ ok: false });
    const down = rig({
      read: async () => {
        throw "unreachable";
      },
    });
    expect(await down.host.open({ open: "staples", present: "page" })).toEqual({ ok: false });
  });
});

describe("a picture", () => {
  it("is a relative path the renderer accepts, naming the core's image proxy", () => {
    const { host } = rig({ screenUrl: `/ui/v1/view/media/${C}/player` });
    const src = host.imageUrl({ asset: "cover-long-way-home" });
    expect(src).toBe(`${IMAGE_MARK}/ui/v1/image/media/${C}/asset/cover-long-way-home`);
    expect(safePath(src)).toBe(src);
    expect(imageRoute(src)).toBe(`/ui/v1/image/media/${C}/asset/cover-long-way-home`);
    const entity = host.imageUrl({ entity: "media_player.kitchen" });
    expect(imageRoute(entity)).toBe(`/ui/v1/image/media/${C}/entity/media_player.kitchen`);
  });

  it("has no address on a tile, and nothing else is taken for one", () => {
    expect(rig({ screenUrl: null }).host.imageUrl({ asset: "x" })).toBe("");
    for (const bad of ["", "ui/v1/image/a", `${IMAGE_MARK}/ui/v1/catalog`, `${IMAGE_MARK}/ui/v1/image/../x`])
      expect(imageRoute(bad)).toBeNull();
  });
});

describe("the host's other parts", () => {
  it("passes back and navigate through only when given", () => {
    expect(rig().host.back).toBeUndefined();
    const back = vi.fn();
    expect(rig({ back }).host.back).toBe(back);
    expect(typeof rig().host.keepAwake()).toBe("function");
  });
});
