// The boundary between the React window and the Preact islands that draw plugin UI (decision
// D101). Plain data and callbacks cross it, nothing from either runtime: the React side passes
// what it read from the core, the island draws it with the core's renderer. island.d.ts states
// this for the React side; preact/island.tsx implements it (`satisfies IslandApi`).

import type { Tile } from "../../vendor/jarvis-view/contracts/tile.ts";
import type { CatalogPlugin, PluginScreen } from "./catalog";

/** One of the owner's things: a plugin, and the tile it drew (or why there is none). */
export interface TileSlot {
  plugin: CatalogPlugin;
  tile: Tile | null;
  /** Asked for a tile and it could not be had (an error envelope, or the read failed). */
  failed: boolean;
  /** Still being read. */
  loading: boolean;
}

export interface TilesProps {
  /** `home`: the four-tile row of the Home board. `things`: the Your things board's grid. */
  variant: "home" | "things";
  slots: TileSlot[];
  /** Answered from the offline copy: actions are disabled until the house answers again. */
  stale: boolean;
  mode: "full" | "simple";
  /** The plugin whose screen is docked, if any (Your things). */
  current: string | null;
  /** Open a plugin's screen (its primary one, or the tile's `open`). */
  open: (plugin: string, screen: string | null) => void;
}

export interface PanelProps {
  plugin: CatalogPlugin;
  screen: PluginScreen;
  /** The core's envelope for the screen; undefined while it is read, null when it failed. */
  reply: unknown;
  stale: boolean;
  mode: "full" | "simple";
  onClose: () => void;
  onRetry: () => void;
}

export interface IslandApi {
  /** Draw (or draw again) a row of tiles into `el`. */
  tiles(el: HTMLElement, props: TilesProps): void;
  /** Draw (or draw again) one plugin screen into `el`. */
  panel(el: HTMLElement, props: PanelProps): void;
  /** Take an island out of `el`. */
  unmount(el: HTMLElement): void;
}
