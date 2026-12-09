import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_TEXT } from "../../../vendor/jarvis-view/web/view/text.tsx";
import { catalogOf, primaryScreen } from "../catalog";
import raw from "../fixtures/plugins.json";
import { DockedScreen } from "./Panel";
import { recordingHost, reply, settle } from "./testing";

let root: HTMLElement;
afterEach(() => {
  render(null, root);
  root.remove();
});

const plugin = (id: string) => {
  const p = (catalogOf(raw.idle.catalog.body) ?? []).find((x) => x.plugin === id);
  if (!p) throw new Error(id);
  return p;
};

function dock(id: string, answer: unknown) {
  root = document.createElement("div");
  document.body.append(root);
  const p = plugin(id);
  const screen = primaryScreen(p);
  if (!screen) throw new Error("no screen");
  const { host, taps } = recordingHost(screen.url);
  const onClose = vi.fn();
  const onRetry = vi.fn();
  act(() =>
    render(
      <DockedScreen
        plugin={p}
        screen={screen}
        reply={answer}
        stale={false}
        mode="full"
        onClose={onClose}
        onRetry={onRetry}
        host={host}
      />,
      root,
    ),
  );
  return { taps, onClose, onRetry, text: () => root.textContent ?? "" };
}

describe("the docked screen, drawn by the core's renderer", () => {
  it("draws the box's shopping list from its envelope", () => {
    const { text } = dock("shopping", reply("idle", "shopping.list"));
    for (const words of ["Shopping", "4 to get", "Fruit & veg", "Lemons", "Kitchen roll"])
      expect(text()).toContain(words);
  });

  it("a tick posts the core's reference unchanged with the ticked value", async () => {
    const { taps } = dock("shopping", reply("idle", "shopping.list"));
    const tick = root.querySelector<HTMLElement>('[aria-label="Tick Lemons"]');
    expect(tick).not.toBeNull();
    await act(async () => {
      tick?.click();
      await settle();
    });
    expect(taps).toEqual([{ ref: raw._meta.ref, key: "test-key-0001", value: true }]);
  });

  it("an empty screen offers the plugin's way into Home Assistant", () => {
    const { text } = dock("media", reply("idle", "media.player"));
    expect(text()).toContain("No speakers are set up yet.");
    expect(text()).toContain("Open the music in Home Assistant");
  });

  it("a screen the plugin could not draw, or a failed read, is the core's error card", () => {
    const { text, onRetry } = dock("shopping", reply("idle", "shopping.staples"));
    expect(text()).toContain(ERROR_TEXT);
    render(null, root);
    root.remove();
    dock("shopping", null);
    expect(root.textContent).toContain(ERROR_TEXT);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("waits quietly while the screen is read, and closes from its own button", () => {
    const { onClose } = dock("timers", undefined);
    expect(root.querySelector("[aria-busy=true]")).not.toBeNull();
    render(null, root);
    root.remove();
    const second = dock("timers", reply("idle", "timers.timers"));
    root.querySelector<HTMLButtonElement>('[aria-label="Close Timers"]')?.click();
    expect(second.onClose).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("opens an item in a side sheet, fetched as a sibling of the screen", async () => {
    dock("shopping", reply("busy", "shopping.list"));
    const item = root.querySelector<HTMLElement>(".jv-item-tap, .jv-item button");
    expect(item).not.toBeNull();
    await act(async () => {
      item?.click();
      await settle();
    });
    expect(root.querySelector(".jv-sheet-side")).not.toBeNull();
  });
});
