// The core answers a tile, glance or view request with an envelope, never the bare surface:
// `{plugin, commit, surface, mode, tile | view, fallback?}` when the plugin drew it, and
// `{plugin, commit, surface, error, fallback?}` when it did not (the core's
// src/ui/serve/service.ts). These take the drawn surface out, or null, so the desk never mistakes
// the envelope for the surface. Kept line for line with the core's src/web/home/surface.ts: the
// web pages once read every tile as "This could not be shown" because hand-made replies hid the
// envelope, so surface.test.ts reads the core's own answers (fixtures/plugins.json).

import type { Tile } from "../../vendor/jarvis-view/contracts/tile.ts";
import type { View } from "../../vendor/jarvis-view/contracts/view.ts";

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The drawn part of an envelope, when it has one and no error. */
function drawn(reply: unknown, key: "tile" | "view"): Record<string, unknown> | null {
  const e = rec(reply);
  if (e === null || e.error !== undefined) return null;
  const s = rec(e[key]);
  return s !== null && typeof s.schema === "string" ? s : null;
}

/** A tile or glance from its envelope; null when the plugin could not draw it. */
export function tileOf(reply: unknown): Tile | null {
  const t = drawn(reply, "tile");
  return t !== null && typeof t.title === "string" ? (t as unknown as Tile) : null;
}

/** A screen or sub-view from its envelope; null when the plugin could not draw it. */
export function viewOf(reply: unknown): View | null {
  const v = drawn(reply, "view");
  return v !== null && Array.isArray(v.body) ? (v as unknown as View) : null;
}

/** The plugin's way into Home Assistant that came with a screen; null when it sent none. */
export function wayOf(reply: unknown): { ha_path: string; label: string } | null {
  const f = rec(rec(reply)?.fallback);
  const path = f?.ha_path;
  const label = f?.label;
  return typeof path === "string" && typeof label === "string" ? { ha_path: path, label } : null;
}
