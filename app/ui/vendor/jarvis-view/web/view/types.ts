// What the renderer needs from the page or the desktop that hosts it. The renderer draws; the host
// talks to the core. Keeping the two apart is what lets the desktop vendor this folder unchanged
// (docs/design/desktop.md 4).

import type { ArgValue, CallAction, ImageRef, OpenAction } from "../../contracts/controls.ts";
import type { ActionResult, ComposerPreview } from "../../contracts/tile.ts";
import type { View } from "../../contracts/view.ts";

/** `docs/design/plugin-ui.md` 4.1. Simple drops `importance: "detail"`; store has 64 px rows. */
export type Mode = "full" | "simple" | "store";
export type Size = "compact" | "regular" | "wide";
export type Theme = "light" | "dark";
/** Where an A6 sheet sits: the phone's bottom sheet, or the desktop's side sheet (plugin-ui.md 4.2). */
export type SheetAt = "bottom" | "side";

/** What a call came back with. A refusal is a value, never a throw. */
export type ActOutcome = { ok: true; result: ActionResult } | { ok: false };

/** A sub-view (A6), or the reason there is none: the core's error card is drawn in its place. */
export type ViewLoad = { ok: true; view: View } | { ok: false };

export type ViewHost = {
  /** W-07: the signed reference, an idempotency key and at most one typed value. */
  act(action: CallAction, value?: ArgValue): Promise<ActOutcome>;
  /** A6: fetch a sub-view of the same plugin. */
  open(action: OpenAction): Promise<ViewLoad>;
  /** A path under the page's own base (the core's image proxy); never another host. */
  imageUrl(ref: ImageRef): string;
  /** A7: Wake Lock on the phone, inhibit sleep on the desktop. Returns the release. */
  keepAwake(): () => void;
  /** Milliseconds since the epoch, for `{value, at, rate}`. */
  now(): number;
  /** The header's back arrow. Absent: no arrow is drawn. */
  back?: () => void;
  /** A tile's `open`: a screen of the same plugin. */
  navigate?: (screen: string) => void;
  /** A4: the composer's microphone. Absent: no microphone is drawn. */
  dictate?: () => Promise<string | null>;
  /** A4: the composer's debounced preview. */
  preview?: (tool: string, text: string) => Promise<ComposerPreview | null>;
};

/** The plugin's way into Home Assistant (its manifest's `ui.fallback`), offered by an empty screen. */
export type HaWay = { ha_path: string; label: string };

export type RenderOptions = {
  mode: Mode;
  size: Size;
  /** Set from the event client: actions are disabled while the data may be stale. */
  stale?: boolean | undefined;
  /** Where a sheet opens. Absent: the bottom sheet. The page asks for the side from 900 px. */
  sheet?: SheetAt | undefined;
};
