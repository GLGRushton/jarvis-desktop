import { describe, expect, it } from "vitest";
import { catalogOf, HOME_ORDER, homeOrder, primaryScreen, quietLine } from "./catalog";
import raw from "./fixtures/plugins.json";

const C = raw._meta.commit;

describe("the catalogue", () => {
  const plugins = catalogOf(raw.idle.catalog.body) ?? [];

  it("reads the core's catalogue: three plugins, their addresses, screens and signed commands", () => {
    expect(plugins.map((p) => p.plugin)).toEqual(["media", "shopping", "timers"]);
    const media = plugins[0];
    expect(media).toMatchObject({
      title: "Music & books",
      icon: "music",
      accent: "cyan",
      commit: C,
      tile: { url: `/ui/v1/tile/media/${C}` },
      glance: { url: `/ui/v1/glance/media/${C}`, kind: "now_playing" },
      fallback: { ha_path: "/media-browser", label: "Open the music in Home Assistant" },
    });
    expect(media?.screens).toEqual([
      { id: "player", title: "Music & books", url: `/ui/v1/view/media/${C}/player`, docks: true },
      { id: "browse", title: "Continue", url: `/ui/v1/view/media/${C}/browse`, docks: false },
    ]);
    const shopping = plugins[1];
    expect(shopping?.glance).toBeNull();
    expect(shopping?.commands).toEqual([
      {
        title: "Add to shopping list",
        field: "text",
        action: { call: "ui_add", value_arg: "text", ref: "v1.test-payload.test-signature" },
      },
    ]);
  });

  it("opens each plugin on its first screen with a desktop panel", () => {
    expect(plugins.map((p) => primaryScreen(p)?.id)).toEqual(["player", "list", "timers"]);
    expect(primaryScreen({ screens: [] })).toBeUndefined();
    const undocked = [
      { id: "a", title: "A", url: "/ui/v1/view/x/c/a", docks: false },
      { id: "b", title: "B", url: "/ui/v1/view/x/c/b", docks: false },
    ];
    expect(primaryScreen({ screens: undocked })?.id).toBe("a");
  });

  it("leaves out what it cannot use rather than guessing", () => {
    const got = catalogOf({
      plugins: [
        { plugin: "ok", title: "OK", screens: [{ id: "s", title: "S", url: "/ui/v1/view/ok/c/s" }] },
        { title: "No id" },
        { plugin: "no-title" },
        null,
        {
          plugin: "odd",
          title: "Odd",
          accent: "pink",
          tile: { url: "https://elsewhere.example/tile" },
          screens: [
            { id: "up", title: "Up", url: "/ui/v1/view/../../api/config" },
            { id: "far", title: "Far", url: "//elsewhere.example/x" },
            { id: "nourl", title: "No address" },
          ],
          commands: [{ title: "Unsigned", action: { call: "x" } }],
        },
      ],
    });
    expect(got?.map((p) => p.plugin)).toEqual(["ok", "odd"]);
    const odd = got?.[1];
    expect(odd?.accent).toBeNull();
    expect(odd?.tile).toBeNull();
    expect(odd?.screens).toEqual([]);
    expect(odd?.commands).toEqual([]);
    expect(catalogOf({})).toBeNull();
    expect(catalogOf(null)).toBeNull();
  });

  it("orders things as the core's Home does, unknown plugins last by id", () => {
    const named = ["zeta", "timers", "alpha", "media", "shopping"].map((plugin) => ({ plugin }));
    expect(homeOrder(named).map((p) => p.plugin)).toEqual(["shopping", "media", "timers", "alpha", "zeta"]);
    expect(HOME_ORDER[0]).toBe("shopping");
  });

  it("gives a plugin without a tile a quiet line of its own", () => {
    const [media, shopping] = plugins;
    if (!media || !shopping) throw new Error("fixture");
    expect(quietLine(shopping)).toBe("Try: “add to shopping list”");
    expect(quietLine(media)).toBe("Ask Jarvis");
    expect(quietLine({ ...media, screens: [{ ...media.screens[1], docks: true } as never] })).toBe(
      "Continue",
    );
  });
});
