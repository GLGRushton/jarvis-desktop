// D-8's first check: a new plugin in the catalogue appears without a release of the app. The
// catalogue is read again when the core says `plugins_changed`, and the new plugin's tile with it.

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { coreCache } from "../data/cache";
import raw from "./fixtures/plugins.json";
import { useThings } from "./useThings";

type Handler = (e: { payload: unknown }) => void;
const C = raw._meta.commit;

function fakeTauri(answer: (route: string) => unknown) {
  const handlers = new Map<string, Handler>();
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd !== "core_get") throw `unexpected ${cmd}`;
    return { data: answer(String(args?.route)), fetched_at_ms: 1, stale: false };
  });
  window.__TAURI__ = {
    core: { invoke: invoke as never },
    event: {
      listen: (async (event: string, h: Handler) => {
        handlers.set(event, h);
        return () => handlers.delete(event);
      }) as never,
    },
  };
  return { invoke, emit: (event: string, payload: unknown) => handlers.get(event)?.({ payload }) };
}

afterEach(() => {
  cleanup();
  coreCache.invalidate(["*"]);
  delete window.__TAURI__;
});

describe("the owner's things", () => {
  it("follow the catalogue: a new plugin appears on plugins_changed, with its tile", async () => {
    const catalog = structuredClone(raw.idle.catalog.body) as { plugins: Record<string, unknown>[] };
    const extra = {
      plugin: "recipes",
      commit: C,
      title: "Recipes",
      icon: "recipe",
      accent: "neutral",
      tile: { url: `/ui/v1/tile/recipes/${C}`, size: ["1x1"] },
      screens: [],
      commands: [],
    };
    const recipesTile = {
      plugin: "recipes",
      commit: C,
      surface: "tile",
      mode: "full",
      tile: { schema: "jarvis.tile/1", title: "Recipes", line: "Tonight: lemon orzo", icon: "recipe" },
    };
    let shown = catalog;
    const answers = raw.idle as Record<string, { body: unknown }>;
    const { emit } = fakeTauri((route) => {
      if (route === "/ui/v1/catalog") return shown;
      if (route === `/ui/v1/tile/recipes/${C}`) return recipesTile;
      const key = Object.entries(answers).find(([, a]) => {
        const b = a.body as { plugin?: string; surface?: string };
        return route === `/ui/v1/${b.surface}/${b.plugin}/${C}`;
      })?.[0];
      return key ? answers[key]?.body : null;
    });
    const stop = coreCache.follow();
    const { result, unmount } = renderHook(() => useThings());
    await waitFor(() => expect(result.current.slots.every((s) => s.tile !== null)).toBe(true));
    expect(result.current.slots.map((s) => s.plugin.plugin)).toEqual(["shopping", "media", "timers"]);

    shown = { ...catalog, plugins: [...catalog.plugins, extra] };
    act(() => emit("core_changed", { topics: ["plugins_changed"] }));
    await waitFor(() => expect(result.current.slots).toHaveLength(4));
    const recipes = result.current.slots.find((s) => s.plugin.plugin === "recipes");
    await waitFor(() => expect(recipes?.tile ?? result.current.slots[3]?.tile).not.toBeNull());
    expect(result.current.slots.map((s) => s.plugin.plugin)).toEqual([
      "shopping",
      "media",
      "timers",
      "recipes",
    ]);
    expect(result.current.slots[3]?.tile?.line).toBe("Tonight: lemon orzo");
    unmount();
    stop();
  });

  it("say which tiles could not be had, and which are still being read", async () => {
    fakeTauri((route) => {
      if (route === "/ui/v1/catalog") return raw.idle.catalog.body;
      if (route.includes("/tile/media/")) return raw.idle["shopping.staples"].body;
      return (raw.idle as Record<string, { body: unknown }>)[
        route.includes("shopping") ? "shopping.tile" : "timers.tile"
      ]?.body;
    });
    const { result } = renderHook(() => useThings());
    await waitFor(() => expect(result.current.slots.some((s) => s.failed)).toBe(true));
    const media = result.current.slots.find((s) => s.plugin.plugin === "media");
    expect(media).toMatchObject({ tile: null, failed: true, loading: false });
  });
});
