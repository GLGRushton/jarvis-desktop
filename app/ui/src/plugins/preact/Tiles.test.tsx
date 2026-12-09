import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OFF_LINE } from "../face";
import raw from "../fixtures/plugins.json";
import type { TilesProps } from "../island-api";
import { opensTo, TileRow } from "./Tiles";
import { type FixtureSet, recordingHost, settle, slots } from "./testing";

let root: HTMLElement;
afterEach(() => {
  render(null, root);
  root.remove();
});

function draw(set: FixtureSet, over: Partial<TilesProps> = {}) {
  root = document.createElement("div");
  document.body.append(root);
  const { host, taps } = recordingHost(null);
  const open = vi.fn();
  const props: TilesProps = {
    variant: "home",
    slots: slots(set),
    stale: false,
    mode: "full",
    current: null,
    open,
    ...over,
  };
  act(() => render(<TileRow {...props} host={host} />, root));
  return { open, taps, text: () => root.textContent ?? "" };
}

const cards = () => [...root.querySelectorAll<HTMLElement>(".pt")];

describe("Home's tiles, from the core's answers", () => {
  it("the box today: each plugin's name and its line, in the core's order", () => {
    const { text } = draw("idle");
    expect(cards().map((c) => c.querySelector(".pt-name")?.textContent)).toEqual([
      "Shopping",
      "Music & books",
      "Timers",
    ]);
    expect(text()).toContain("Fruit & veg, Meat & fish");
    expect(text()).toContain("No speakers set up");
    expect(text()).toContain("Nothing running");
    expect(root.querySelector(".pt-badge")?.getAttribute("aria-label")).toBe("4 waiting");
    expect(text()).not.toContain("This could not be shown");
  });

  it("what plays and a running timer, as the core's fixtures draw them", () => {
    const { text } = draw("busy");
    expect(text()).toContain("The Long Way Home");
    expect(text()).toContain("Kitchen · paused");
    expect(root.querySelector(".pt-art")).not.toBeNull();
    expect(root.querySelector(".pt-clock")?.textContent).toBe("6:12");
  });

  it("a tap on the play button posts the core's reference unchanged", async () => {
    const { taps } = draw("busy");
    const play = root.querySelector<HTMLButtonElement>("button.pt-play");
    expect(play?.getAttribute("aria-label")).toBe("Play, Kitchen");
    await act(async () => {
      play?.click();
      await settle();
    });
    expect(taps).toEqual([{ ref: raw._meta.ref, key: "test-key-0001" }]);
  });

  it("controls are off while the data is stale", () => {
    draw("busy", { stale: true });
    expect(root.querySelector<HTMLButtonElement>("button.pt-play")?.disabled).toBe(true);
  });

  it("a tap on a card opens its plugin's screen: the tile's own, else the first that docks", () => {
    const { open } = draw("idle");
    for (const c of cards()) c.querySelector<HTMLButtonElement>(".pt-main")?.click();
    expect(open.mock.calls).toEqual([
      ["shopping", "list"],
      ["media", "player"],
      ["timers", "timers"],
    ]);
    for (const s of slots("idle")) expect(opensTo(s)).not.toBeNull();
  });

  it("a tile that could not be drawn keeps its plugin's name and says so", () => {
    const failed = slots("idle").map((s) => ({ ...s, tile: null, failed: true }));
    const { text } = draw("idle", { slots: failed });
    expect(cards()).toHaveLength(3);
    expect(text().match(new RegExp(OFF_LINE, "g"))).toHaveLength(3);
    expect(text()).toContain("Music & books");
  });

  it("Home shows four, Your things at most six", () => {
    const base = slots("idle");
    const many = Array.from({ length: 9 }, (_, i) => {
      const s = base[i % base.length];
      if (!s) throw new Error("fixture");
      return { ...s, plugin: { ...s.plugin, plugin: `p${i}`, title: `Thing ${i}` } };
    });
    draw("idle", { slots: many });
    expect(cards()).toHaveLength(4);
    render(null, root);
    draw("idle", { slots: many, variant: "things" });
    expect(cards()).toHaveLength(6);
  });

  it("Your things marks the docked plugin and draws no actions on its cards", () => {
    draw("busy", { variant: "things", current: "media" });
    expect(root.querySelector(".pt-current .pt-name")?.textContent).toBe("Music & books");
    expect(root.querySelector("[aria-current]")).not.toBeNull();
    expect(root.querySelector(".pt-foot")).toBeNull();
  });
});
