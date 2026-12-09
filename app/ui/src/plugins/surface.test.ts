// The desk and the core must agree on what a surface reply looks like. Hand-made replies once hid
// a mismatch on the web pages (every tile read "This could not be shown"), so these read the
// core's own answers: fixtures/plugins.json was served by the core's UI service and signed by its
// signing (scripts/plugin-fixtures.mjs), in exactly the shape the owner's box sent on 9 December
// 2026, with fictional content.

import { describe, expect, it } from "vitest";
import raw from "./fixtures/plugins.json";
import { tileOf, viewOf, wayOf } from "./surface";

type Answer = { status: number; body: Record<string, unknown> };
const sets = { idle: raw.idle, busy: raw.busy } as unknown as Record<string, Record<string, Answer>>;

const each = (pick: (key: string, a: Answer) => boolean) =>
  Object.entries(sets).flatMap(([set, answers]) =>
    Object.entries(answers)
      .filter(([k, a]) => pick(k, a))
      .map(([k, a]) => [`${set}/${k}`, a] as const),
  );

describe("the core's surface replies", () => {
  it.each(each((_, a) => a.body.tile !== undefined))("%s is a tile with its title", (_, a) => {
    const t = tileOf(a.body);
    expect(t).not.toBeNull();
    expect(t?.schema).toBe("jarvis.tile/1");
    expect(typeof t?.title).toBe("string");
  });

  it.each(each((_, a) => a.body.view !== undefined))("%s is a view with a body", (_, a) => {
    const v = viewOf(a.body);
    expect(v).not.toBeNull();
    expect(v?.schema).toBe("jarvis.view/1");
    expect(Array.isArray(v?.body)).toBe(true);
    expect(tileOf(a.body)).toBeNull();
  });

  it.each(each((_, a) => a.body.error !== undefined))("%s, a failed surface, is null", (_, a) => {
    expect(tileOf(a.body)).toBeNull();
    expect(viewOf(a.body)).toBeNull();
    // The way into Home Assistant still comes with it.
    expect(wayOf(a.body)).toEqual({ ha_path: expect.any(String), label: expect.any(String) });
  });

  it("every envelope names its plugin, commit and surface, as the box's did", () => {
    for (const [, a] of each((k) => k !== "catalog")) {
      expect(Object.keys(a.body)).toEqual(expect.arrayContaining(["plugin", "commit", "surface"]));
      expect(a.body.commit).toBe(raw._meta.commit);
      expect(a.body.mode === undefined).toBe(a.body.error !== undefined);
    }
  });

  it("the bare surface (the old, wrong reading) is not mistaken for an envelope", () => {
    const tile = (raw.idle["shopping.tile"].body as { tile: unknown }).tile;
    const view = (raw.idle["shopping.list"].body as { view: unknown }).view;
    expect(tileOf(tile)).toBeNull();
    expect(viewOf(view)).toBeNull();
    expect(tileOf(null)).toBeNull();
    expect(viewOf("view")).toBeNull();
  });

  it("a screen's way into Home Assistant comes from its envelope", () => {
    expect(wayOf(raw.idle["media.player"].body)).toEqual({
      ha_path: "/media-browser",
      label: "Open the music in Home Assistant",
    });
    expect(wayOf(raw.idle["timers.timers"].body)).toBeNull();
  });

  it("every call action carries the core's reference, and no bound arguments", () => {
    const text = JSON.stringify({ idle: raw.idle, busy: raw.busy });
    const calls = [...text.matchAll(/"call":/g)].length;
    const refs = [...text.matchAll(/"ref": ?"v1\.test-payload\.test-signature"/g)].length;
    expect(calls).toBeGreaterThan(10);
    expect(refs).toBe(calls);
    expect(text).not.toContain('"args"');
  });
});
