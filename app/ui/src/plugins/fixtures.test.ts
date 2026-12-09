import { describe, expect, it } from "vitest";
import { catalogOf } from "./catalog";
import { FIXTURE_COMMIT, pluginFixtureAct, pluginFixtureGet, pluginFixtureImage, TEST_REF } from "./fixtures";
import { tileOf, viewOf } from "./surface";

const q = (s = "") => new URLSearchParams(s);
const data = (route: string, s = "") => pluginFixtureGet(route, q(s))?.data;

describe("the fixture shell's plugin routes", () => {
  it("answer every address the catalogue gives, in both sets", () => {
    for (const set of ["", "plugins=busy"]) {
      const plugins = catalogOf(data("/ui/v1/catalog", set)) ?? [];
      expect(plugins).toHaveLength(3);
      for (const p of plugins) {
        if (p.tile) expect(tileOf(data(p.tile.url, set)), p.tile.url).not.toBeNull();
        if (p.glance) expect(tileOf(data(p.glance.url, set)), p.glance.url).not.toBeNull();
        const first = p.screens.find((s) => s.docks);
        if (first) expect(viewOf(data(`${first.url}?size=regular`, set)), first.url).not.toBeNull();
      }
    }
  });

  it("leave other routes to the rest of the fixtures, and refuse unknown versions", () => {
    expect(pluginFixtureGet("/api/v1/health", q())).toBeUndefined();
    expect(() => pluginFixtureGet(`/ui/v1/tile/media/${"0".repeat(40)}`, q())).toThrow();
    expect(() => pluginFixtureGet("/ui/v1/elsewhere", q())).toThrow();
    expect(() => pluginFixtureGet("/ui/v1/catalog", q("core=unreachable"))).toThrow();
  });

  it("answer a screen the plugin did not draw with the core's error envelope", () => {
    const got = data(`/ui/v1/view/media/${FIXTURE_COMMIT}/browse`) as Record<string, unknown>;
    expect(got).toMatchObject({ plugin: "media", surface: "screen.browse", error: "error" });
    expect(viewOf(got)).toBeNull();
    const broken = data(`/ui/v1/tile/shopping/${FIXTURE_COMMIT}`, "plugins=broken");
    expect(tileOf(broken)).toBeNull();
    expect((data("/ui/v1/catalog", "plugins=none") as { plugins: unknown[] }).plugins).toEqual([]);
  });

  it("start moving values from now, so a timer is running when the page opens", () => {
    const t = tileOf(data(`/ui/v1/tile/timers/${FIXTURE_COMMIT}`, "plugins=busy"));
    expect(Date.now() - Date.parse(t?.timer?.at ?? "")).toBeLessThan(60_000);
  });

  it("act only on the test reference, and serve pictures only from the image proxy", () => {
    expect(pluginFixtureAct({ ref: TEST_REF, key: "test-key-0001" })).toEqual({ result: "done" });
    expect(() => pluginFixtureAct({ ref: "v1.other.ref", key: "test-key-0001" })).toThrow();
    expect(pluginFixtureImage(`/ui/v1/image/media/${FIXTURE_COMMIT}/asset/cover`)).toMatch(
      /^data:image\/png;base64,/,
    );
    expect(() => pluginFixtureImage("/ui/v1/catalog")).toThrow();
  });
});
