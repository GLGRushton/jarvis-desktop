// Architecture 8.8 and `docs/design/plugin-ui.md` section 4: the plugin screen vocabulary,
// `jarvis.view/1` and `jarvis.tile/1`. Types only. The authority is the JSON Schemas in
// src/ui/schema/: a view is validated against them, then against the caps and the calm rules,
// before any of it is believed. Plugin text is only ever text: no field takes markup, a URL or a
// style.

import type {
  Action,
  Button,
  CallAction,
  Chip,
  Header,
  ImageRef,
  MediaState,
  Moving,
  OpenAction,
  ScreenOptions,
} from "./controls.ts";

/** Every node may carry these. `importance: "detail"` is dropped in simple mode. */
type NodeBase = { id?: string; importance?: "detail"; fallback?: string };

export type TextNode = NodeBase & {
  type: "text";
  text: string;
  style?: "body" | "lead" | "caption";
};
export type FactsNode = NodeBase & { type: "facts"; facts: { label: string; value: string }[] };

export type SectionNode = NodeBase & {
  type: "section";
  title?: string;
  subtitle?: string;
  count?: number;
  /** A3 */
  sticky?: boolean;
  reorder?: { action: CallAction };
  /** A2: one per view. */
  tray?: { collapsed: boolean; count: number; clear?: CallAction };
  children: ViewNode[];
};

export type Item = NodeBase & {
  type: "item";
  title: string;
  subtitle?: string;
  trailing?: string;
  icon?: string;
  image?: ImageRef;
  /** A1 */
  check?: { checked: boolean; action: CallAction };
  qty?: { value: number; unit?: string; step_action?: CallAction };
  meta?: { by?: string; pending?: boolean; changed_by?: string };
  open?: OpenAction;
  action?: Action;
};

export type ListNode = NodeBase & { type: "list"; items: Item[] };
/** A12: the only grid. Two columns, at most twelve items. */
export type GridNode = NodeBase & { type: "grid"; items: Item[] };

export type ToggleNode = NodeBase & {
  type: "toggle";
  label: string;
  subtitle?: string;
  on: boolean;
  action: CallAction;
};

export type ChipsNode = NodeBase & { type: "chips"; chips: Chip[] };

export type InputNode = NodeBase & {
  type: "input";
  label: string;
  kind: "text" | "number" | "slider";
  value?: string | number;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  action: CallAction;
};

export type ActionsNode = NodeBase & { type: "actions"; buttons: Button[] };

export type ProgressNode = NodeBase & {
  type: "progress";
  label?: string;
  value: number | Moving;
  max: number;
};

/** A11: `style: "ring"` with a label and up to two actions (+1 min, Stop). */
export type TimerNode = NodeBase & {
  type: "timer";
  label: string;
  subtitle?: string;
  /** Seconds left, usually with `rate: -1`. */
  remaining: Moving;
  total?: number;
  style?: "plain" | "bar" | "ring";
  actions?: Button[];
};

export type MediaKind = "music" | "book" | "podcast" | "radio";

/** A10: the controls follow the kind; one that is absent is not drawn. */
export type MediaControls = {
  play_pause?: CallAction;
  stop?: CallAction;
  previous?: CallAction;
  next?: CallAction;
  back_30?: CallAction;
  forward_30?: CallAction;
  seek?: CallAction;
  speed?: CallAction;
  sleep?: CallAction;
  chapters?: OpenAction;
};

export type MediaRoom = {
  id: string;
  name: string;
  state: MediaState;
  title?: string;
  volume?: number;
  action?: Action;
};

export type MediaNode = NodeBase & {
  type: "media";
  kind: MediaKind;
  state: MediaState;
  room: { id: string; name: string };
  title?: string;
  subtitle?: string;
  image?: ImageRef;
  position?: Moving;
  duration?: number;
  volume?: { value: number; action: CallAction };
  controls?: MediaControls;
  /** A9: rooms, never devices. */
  rooms?: MediaRoom[];
  /** A9: someone else is playing here; the core draws "<name> is playing here. Replace?". */
  owner?: { name: string; started_at: string };
  browse?: OpenAction;
};

export type ImageNode = NodeBase & { type: "image"; image: ImageRef; alt: string };

export type NoticeNode = NodeBase & {
  type: "notice";
  /** "ok" passes the schema and fails the calm rules: normal is silent. */
  kind: "info" | "warning" | "error" | "ok";
  text: string;
  action?: Button;
};

export type EmptyNode = NodeBase & { type: "empty"; text: string; action?: Button };

/** A4: field, microphone, a live preview from a `ui` tool, suggestions shown only when focused. */
export type ComposerNode = NodeBase & {
  type: "composer";
  label: string;
  placeholder?: string;
  mic?: boolean;
  preview_tool?: string;
  suggest?: Chip[];
  submit: CallAction;
};

/** A8: a pager of big cards; durations become timer chips. */
export type Step = {
  title: string;
  text: string;
  timers?: { label: string; seconds: number; action: CallAction }[];
};
export type StepsNode = NodeBase & { type: "steps"; steps: Step[]; at?: number };

/** A node from a later minor version: an older client draws only its `fallback` text. */
export type UnknownNode = { type: string; fallback: string; [key: string]: unknown };

export type ViewNode =
  | TextNode
  | FactsNode
  | SectionNode
  | ListNode
  | Item
  | GridNode
  | ToggleNode
  | ChipsNode
  | InputNode
  | ActionsNode
  | ProgressNode
  | TimerNode
  | MediaNode
  | ImageNode
  | NoticeNode
  | EmptyNode
  | ComposerNode
  | StepsNode;

/** `jarvis.view/1`, or `jarvis.view/1.<minor>`: one screen or sub-view. */
export type View = {
  schema: string;
  header: Header;
  options?: ScreenOptions;
  body: (ViewNode | UnknownNode)[];
};
