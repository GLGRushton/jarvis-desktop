import { describe, expect, it } from "vitest";
import { catalogOf } from "./catalog";
import { faceOf, OFF_LINE } from "./face";
import raw from "./fixtures/plugins.json";
import { tileOf } from "./surface";

const plugins = catalogOf(raw.idle.catalog.body) ?? [];
const plugin = (id: string) => {
  const p = plugins.find((x) => x.plugin === id);
  if (!p) throw new Error(id);
  return p;
};
const tile = (set: "idle" | "busy", key: string) =>
  tileOf((raw[set] as Record<string, { body: unknown }>)[key]?.body);
const AT = Date.parse("2026-12-08T18:00:00Z");

describe("a tile's face draws what the plugin said, and nothing more", () => {
  it("the box's tiles today: the line, under the plugin's own name", () => {
    expect(faceOf(plugin("media"), tile("idle", "media.tile"), false, AT)).toEqual({
      kind: "text",
      headline: "No speakers set up",
      sub: null,
    });
    expect(faceOf(plugin("timers"), tile("idle", "timers.tile"), false, AT)).toEqual({
      kind: "text",
      headline: "Nothing running",
      sub: null,
    });
    expect(faceOf(plugin("shopping"), tile("idle", "shopping.tile"), false, AT)).toEqual({
      kind: "text",
      headline: "Fruit & veg, Meat & fish",
      sub: null,
    });
  });

  it("what plays: the title, and the room and state", () => {
    expect(faceOf(plugin("media"), tile("busy", "media.tile"), false, AT)).toEqual({
      kind: "media",
      headline: "The Long Way Home",
      sub: "Kitchen · paused",
      playing: false,
    });
  });

  it("a running timer counts down from the value it was sent", () => {
    const t = tile("busy", "timers.tile");
    expect(faceOf(plugin("timers"), t, false, AT)).toEqual({
      kind: "timer",
      label: "Pasta · 6 min left",
      clock: "6:12",
      sub: null,
    });
    expect(faceOf(plugin("timers"), t, false, AT + 12_000)).toMatchObject({ clock: "6:00" });
    expect(faceOf(plugin("timers"), t, false, AT + 400_000)).toMatchObject({ clock: "Done" });
    // A glance names the timer itself; its line goes under.
    expect(faceOf(plugin("timers"), tile("busy", "timers.glance"), false, AT)).toEqual({
      kind: "timer",
      label: "Pasta",
      clock: "6:12",
      sub: "Kitchen timer",
    });
  });

  it("progress and a value, from tiles of their own", () => {
    const base = { schema: "jarvis.tile/1", title: "Timers" };
    const half = { ...base, line: "Washer", progress: { value: 50, max: 200 } };
    expect(faceOf(plugin("timers"), half, false, AT)).toEqual({
      kind: "progress",
      label: "Washer",
      percent: 25,
      sub: null,
    });
    expect(faceOf(plugin("timers"), { ...base, value: "9°", line: "Rain later" }, false, AT)).toEqual({
      kind: "text",
      headline: "9°",
      sub: "Rain later",
    });
  });

  it("no tile: the plugin's name and its line; a failed one says it is not available", () => {
    expect(faceOf(plugin("shopping"), null, false, AT)).toEqual({
      kind: "quiet",
      sub: "Try: “add to shopping list”",
    });
    expect(faceOf(plugin("shopping"), null, true, AT)).toEqual({ kind: "quiet", sub: OFF_LINE });
  });
});
