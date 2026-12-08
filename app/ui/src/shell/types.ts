// What the Tauri shell sends and accepts. Names and shapes mirror app/src-tauri (events.rs, voice.rs,
// wake.rs, update.rs, settings.rs); keep them in step.

/** Connection status (`status` event, `get_status` command). */
export type Status =
  | "not_set_up"
  | "signed_out"
  | "connecting"
  | "unreachable"
  | "certificate_refused"
  | "connected";

/** The voice phase (`voice` event). */
export type VoicePhase = "idle" | "listening" | "thinking" | "speaking";

/** What happened in a turn (`turn` event). */
export type TurnUpdate =
  | { kind: "heard"; text: string }
  | { kind: "reply"; text: string }
  | { kind: "failed"; code: string };

/** The on-PC wake word (`wake` event). */
export type WakeIndicator = "off" | "listening" | "triggered" | "streaming";

/** What the updater found or did (`update` event). */
export type UpdateEvent =
  | { kind: "checking" }
  | { kind: "up_to_date" }
  | { kind: "available"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "failed"; message: string };

/** The person's settings (`get_settings` / `save_settings`). Unknown fields are kept as they are. */
export interface Settings {
  addresses: string[];
  pipeline: string | null;
  client_certificate: string | null;
  speak_replies: boolean;
  microphone: string | null;
  speaker: string | null;
  wake_word: boolean;
  wake_sensitivity: number;
  [other: string]: unknown;
}

/** The highest wake-word sensitivity the shell accepts (settings.rs MAX_WAKE_SENSITIVITY). */
export const MAX_WAKE_SENSITIVITY = 0.7;

/** Mute and do not disturb (`quiet` event, `get_quiet`, `set_muted`, `set_do_not_disturb`). */
export interface Quiet {
  muted: boolean;
  do_not_disturb: boolean;
}

/** One hotkey (`get_hotkeys`): the keys chosen (null when off) and whether Windows gave them to us. */
export interface HotkeySlot {
  keys: string | null;
  registered: boolean;
}

export interface HotkeyStatus {
  summon: HotkeySlot;
  talk: HotkeySlot;
}

/** A global hotkey went down or up (`hotkey` event). */
export interface HotkeyEvent {
  state: "pressed" | "released";
  action: "summon" | "talk";
}

/** What happened to a toast (`toast_test`). */
export type ToastOutcome = "shown" | "held" | "not_shown";

/** What is behind the main window's page (`window_material`). */
export type WindowMaterial = "mica" | "none";

/** Events the window listens to. */
export interface ShellEvents {
  status: Status;
  voice: VoicePhase;
  turn: TurnUpdate;
  wake: WakeIndicator;
  update: UpdateEvent;
  core_changed: { topics: string[] };
  quiet: Quiet;
  hotkey: HotkeyEvent;
  /** D-9: the shell asks the main window to open a page (`{ path: "/approvals/<id>" }`). */
  navigate: { path: string };
  /** D-9: the summon bar was just shown; focus and clear its input. */
  "summon-shown": unknown;
}
