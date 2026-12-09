// What a plugin's tile says on the desk's calm cards (the Home and Your things boards), decided from
// the tile the plugin drew and nothing else: no words are made up for a plugin. Pure, so each
// shape the core sends has a test (face.test.ts).

import type { Tile } from "../../vendor/jarvis-view/contracts/tile.ts";
import { clock, current } from "../../vendor/jarvis-view/web/view/moving.ts";
import { type CatalogPlugin, quietLine } from "./catalog";

/** The core page's words for a tile that could not be shown (src/web/home/things.tsx). */
export const OFF_LINE = "Not available right now";

export type Face =
  /** What plays or waits paused: the title, and the room and state. */
  | { kind: "media"; headline: string; sub: string | null; playing: boolean }
  /** A countdown: what it is for, and the time left. */
  | { kind: "timer"; label: string | null; clock: string; sub: string | null }
  /** Progress: what it is, the share done. */
  | { kind: "progress"; label: string | null; percent: number; sub: string | null }
  /** Words only: a headline and the line under it. */
  | { kind: "text"; headline: string; sub: string | null }
  /** The plugin drew nothing: its name and one quiet line. */
  | { kind: "quiet"; sub: string };

/** A tile's own title, when it says more than the plugin's name. */
const ownTitle = (p: CatalogPlugin, t: Tile): string | null =>
  t.title.trim() !== "" && t.title !== p.title ? t.title : null;

/**
 * The face of `tile` for plugin `p` at `now`. `tile` is null when the plugin sent none:
 * `failed` says whether it was asked and could not draw one.
 */
export function faceOf(p: CatalogPlugin, tile: Tile | null, failed: boolean, now: number): Face {
  if (tile === null) return { kind: "quiet", sub: failed ? OFF_LINE : quietLine(p) };
  const line = tile.line ?? null;
  const own = ownTitle(p, tile);
  if (tile.media !== undefined) {
    const m = tile.media;
    return {
      kind: "media",
      headline: m.title,
      sub: line ?? [m.room, m.state].filter(Boolean).join(" · "),
      playing: m.state === "playing",
    };
  }
  if (tile.timer !== undefined) {
    const left = current(tile.timer, now);
    const label = own ?? line;
    return {
      kind: "timer",
      label,
      clock: left <= 0 ? "Done" : clock(left),
      sub: label === line ? null : line,
    };
  }
  if (tile.progress !== undefined && tile.progress.max > 0) {
    const value = current(tile.progress.value, now, tile.progress.max);
    const label = own ?? line;
    return {
      kind: "progress",
      label,
      percent: Math.round((100 * value) / tile.progress.max),
      sub: label === line ? null : line,
    };
  }
  if (tile.value !== undefined) return { kind: "text", headline: tile.value, sub: own ?? line };
  const headline = own ?? line ?? p.title;
  return { kind: "text", headline, sub: headline === line ? null : line };
}
