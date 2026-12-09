// The view renderer (plan-ui W-03): the core's components draw every plugin view and tile, on
// the phone and, vendored by scripts/export-renderer.ts, on the desktop. Nothing here talks to the
// core: the host passed in does.

export { OverflowMenu } from "./header.tsx";
export { clock, valueAt } from "./moving.ts";
export { ConfirmDialog, FAILED_TEXT, Layer, TOAST_MS, Toast } from "./overlays.tsx";
export { canvasAllowed, drawable, KNOWN_TYPES, prune, pruneNodes } from "./prune.ts";
export { safePath } from "./safe.ts";
export { ViewScreen, type ViewScreenProps } from "./screen.tsx";
export { ERROR_TEXT, ErrorCard, UPDATE_LINE, UpdateLine } from "./text.tsx";
export { MAX_TILES, TileCard, TileGrid, type TileGridProps } from "./tile.tsx";
export type {
  ActOutcome,
  HaWay,
  Mode,
  RenderOptions,
  SheetAt,
  Size,
  Theme,
  ViewHost,
  ViewLoad,
} from "./types.ts";
