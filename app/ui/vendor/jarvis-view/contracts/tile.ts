// Architecture 8.8: `jarvis.tile/1` and what an action or a composer preview returns. Types only;
// the authority is the JSON Schemas in src/ui/schema/.

import type { Accent, Button, CallAction, MediaState, Moving } from "./controls.ts";

/** `jarvis.tile/1`: a Home tile or a glance row. Tiles keep one quick action. */
export type Tile = {
  schema: string;
  title: string;
  line?: string;
  value?: string;
  badge?: number;
  icon?: string;
  accent?: Accent;
  timer?: Moving;
  progress?: { value: number | Moving; max: number };
  media?: { state: MediaState; title: string; room: string };
  /**
   * A now-playing glance's volume, 0 to 100, as the desktop's bar draws it. The action takes the
   * slider's value as its `value_arg`; a tile without it draws no slider.
   */
  volume?: { value: number; action: CallAction };
  action?: Button;
  open?: string;
  fallback?: string;
};

/** A5: what a write may return. The core shows the toast with an 8 s undo. */
export type ActionResult = { toast?: string; undo?: CallAction };

/** A4: what a composer's `preview_tool` returns. */
export type ComposerPreview = { text: string; chips?: { label: string }[] };
