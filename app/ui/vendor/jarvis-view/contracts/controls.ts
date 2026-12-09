// Architecture 8.8: the parts of the plugin screen vocabulary that views and tiles share, and why
// one was refused. Types only; the authority is the JSON Schemas in src/ui/schema/.

/** A value that moves on its own: `value` at the instant `at`, changing by `rate` per second. */
export type Moving = { value: number; at: string; rate: number };

/** Scalar arguments a control binds; the core signs them into the action reference (W-07). */
export type ArgValue = string | number | boolean | null | (string | number | boolean | null)[];

/** Optimistic updates come from this fixed list, never from the plugin's own code. */
export type Optimistic = "check" | "qty" | "toggle" | "slider" | "transport";

/** Asked by the core, in the core's own dialog, before the call is made. Never a plugin dialog. */
export type Confirm = { text: string; yes: string; no?: string };

/** Call one of the plugin's bindable tools (manifest `ui.actions`). */
export type CallAction = {
  call: string;
  args?: Record<string, ArgValue>;
  /** The argument the one typed value (a tick, a number, the composer's text) is put into. */
  value_arg?: string;
  /** The accessible name when the control has no visible label. */
  label?: string;
  confirm?: Confirm;
  optimistic?: Optimistic;
  /**
   * W-07: the core's signed reference, set when the view is served, in place of `args`. A plugin
   * never sends one (the schema refuses it); the page posts it back unchanged to `/ui/v1/act`.
   */
  ref?: string;
};

/** A6: open a sub-view of the same plugin as a sheet (desktop: side sheet) or a page. */
export type OpenAction = {
  open: string;
  present: "sheet" | "page";
  params?: Record<string, string | number | boolean>;
  label?: string;
};

export type Action = CallAction | OpenAction;

/** An image is never a URL: a Home Assistant entity's picture or a plugin asset, core-proxied. */
export type ImageRef = { entity: string } | { asset: string };

export type Button = {
  label: string;
  style?: "primary" | "secondary" | "quiet" | "danger";
  icon?: string;
  action: Action;
};

export type IconButton = { icon: string; label: string; action: Action };

export type MediaState = "playing" | "paused" | "idle" | "off";

/** The closed accent palette; each maps to a token, never to a colour the plugin chooses. */
export type Accent = "cyan" | "brass" | "green" | "amber" | "red" | "blue" | "neutral";

export type Chip = { label: string; selected?: boolean; action?: Action };

/** `mode: "full"` keeps the entry out of simple mode. */
export type OverflowEntry = { label: string; icon?: string; action: Action; mode?: "full" };

export type Header = {
  title: string;
  subtitle?: string;
  back?: boolean;
  /** At most one icon action; everything else goes in the overflow menu. */
  action?: IconButton;
  overflow?: OverflowEntry[];
};

/** A7: the core decides how (Wake Lock on the phone, inhibit sleep on the desktop). */
export type ScreenOptions = { keep_awake?: boolean; large?: boolean; hide_chrome?: boolean };

/** Why a view, tile or result was refused. `path` is a JSON pointer into what the plugin sent. */
export type ViewProblem = {
  rule: "schema" | "cap" | "calm";
  path: string;
  message: string;
};
