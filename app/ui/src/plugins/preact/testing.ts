// Shared by the island tests: the core's own answers (fixtures/plugins.json) as tile slots, and a
// host that records every tap.

import type { ViewHost } from "../../../vendor/jarvis-view/web/view/types.ts";
import { catalogOf, homeOrder } from "../catalog";
import raw from "../fixtures/plugins.json";
import { createHost } from "../host";
import type { TileSlot } from "../island-api";
import { tileOf } from "../surface";

export type FixtureSet = "idle" | "busy";
const answers = (set: FixtureSet) => raw[set] as Record<string, { body: unknown }>;

export function slots(set: FixtureSet): TileSlot[] {
  const plugins = homeOrder(catalogOf(answers(set).catalog?.body) ?? []);
  return plugins.map((plugin) => ({
    plugin,
    tile: tileOf(answers(set)[`${plugin.plugin}.tile`]?.body),
    failed: false,
    loading: false,
  }));
}

export function reply(set: FixtureSet, key: string): unknown {
  return answers(set)[key]?.body;
}

export function recordingHost(screenUrl: string | null): { host: ViewHost; taps: unknown[] } {
  const taps: unknown[] = [];
  const host = createHost({
    read: async (route) => {
      const key = route.replace(/^\/ui\/v1\/view\/([a-z-]+)\/[0-9a-f]{40}\/([A-Za-z0-9_.-]+).*$/, "$1.$2");
      return answers("busy")[key]?.body ?? null;
    },
    tap: async (t) => {
      taps.push(t);
      return { result: "done" };
    },
    key: () => "test-key-0001",
    now: () => Date.parse("2026-12-08T18:00:00Z"),
    screenUrl,
  });
  return { host, taps };
}

/** Let promises and Preact's batched renders settle. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}
