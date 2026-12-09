// The renderer's shared state, handed down by context so a node component needs only its node.

import { createContext, type VNode } from "preact";
import { useContext } from "preact/hooks";
import type { Action, ArgValue, ImageRef } from "../../contracts/controls.ts";
import type { ComposerPreview } from "../../contracts/tile.ts";
import type { AnyNode } from "./prune.ts";
import type { Mode, SheetAt, Size } from "./types.ts";

export type Render = {
  mode: Mode;
  size: Size;
  /** Where an A6 sheet opens: the bottom on a phone, the right-hand side on a wide screen. */
  sheet: SheetAt;
  /** Controls are disabled while the connection is stale (W-01's event client). */
  stale: boolean;
  /** Milliseconds since the epoch, for moving values. */
  now: number;
  /** Run an action: confirm, call, toast and undo, or open a sheet or page. Never throws. */
  run(action: Action, value?: ArgValue): Promise<boolean>;
  image(ref: ImageRef): string | null;
  preview?: ((tool: string, text: string) => Promise<ComposerPreview | null>) | undefined;
  dictate?: (() => Promise<string | null>) | undefined;
  /** Draws a list of nodes; sections use it for their children (no import cycle). */
  nodes(nodes: readonly AnyNode[]): VNode | null;
};

const fallback: Render = {
  mode: "simple",
  size: "regular",
  sheet: "bottom",
  stale: true,
  now: 0,
  run: async () => false,
  image: () => null,
  nodes: () => null,
};

export const RenderContext = createContext<Render>(fallback);

export function useRender(): Render {
  return useContext(RenderContext);
}
