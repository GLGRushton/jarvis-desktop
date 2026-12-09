// Typed wrappers for the shell's commands. Every name here is registered in app/src-tauri's
// `generate_handler!` (src/main.rs); commands.test.ts checks that, so a rename on either side fails
// the tests instead of failing quietly in the app.

import { invoke } from "./bridge";
import type { HotkeyStatus, Quiet, Settings, Status, ToastOutcome, WindowMaterial } from "./types";

/** One tap on a plugin screen (card D-8): the core's signed reference unchanged, a fresh key, a value. */
export interface TapBody {
  ref: string;
  key: string;
  value?: unknown;
}

export const shell = {
  getStatus: () => invoke<Status>("get_status"),
  sendText: (text: string) => invoke<void>("send_text", { text }),
  /** The talk toggle (D9): press to talk, press again to send, press while he speaks to stop him. */
  pushToTalk: () => invoke<void>("push_to_talk"),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (next: Settings) => invoke<void>("save_settings", { new: next }),
  signIn: () => invoke<void>("sign_in"),
  signInWithToken: (token: string) => invoke<void>("sign_in_with_token", { token }),
  signOut: () => invoke<void>("sign_out"),
  setWakeWord: (on: boolean) => invoke<void>("set_wake_word", { on }),
  wakeWordAttribution: () => invoke<string>("wake_word_attribution"),
  appVersion: () => invoke<string>("app_version"),
  /** The summon hotkey's label if it is registered (older call; `getHotkeys` says more). */
  hotkeyLabel: () => invoke<string | null>("hotkey_label"),
  checkForUpdate: () => invoke<void>("check_for_update"),
  installUpdate: () => invoke<void>("install_update"),

  /** D-8: post one tap to the core's `/ui/v1/act`; resolves the core's `{result, toast?, undo?}`. */
  coreAct: (tap: TapBody) => invoke<unknown>("core_act", { tap }),
  /** D-8: one of a plugin screen's pictures (`/ui/v1/image/...`) as a `data:` URL. */
  coreImage: (route: string) => invoke<string>("core_image", { route }),

  /** Open one of the house's own pages (an approval, the safe-mode exit). Decisions happen only there. */
  openHousePage: (path: string) => invoke<void>("open_house_page", { path }),

  /** D40: the two hotkeys and whether each is registered. */
  getHotkeys: () => invoke<HotkeyStatus>("get_hotkeys"),
  /** D40: change the hotkeys; empty or null switches one off. Rejects with the reason. */
  setHotkeys: (summon: string | null, talk: string | null) =>
    invoke<HotkeyStatus>("set_hotkeys", { summon, talk }),
  /** Hold to talk: `true` when the button or Space goes down, `false` when it comes up. */
  talkHold: (pressed: boolean) => invoke<void>("talk_hold", { pressed }),
  /** Hide the summon bar (Esc, or after it ran something). */
  summonHide: () => invoke<void>("summon_hide"),
  /** Show the main window at a page; it receives `navigate {path}`. */
  openMainAt: (path: string) => invoke<void>("open_main_at", { path }),
  /** Hide the tray flyout. */
  flyoutHide: () => invoke<void>("flyout_hide"),

  /** The main window's frame (D48). */
  windowMaterial: () => invoke<WindowMaterial>("window_material"),
  windowMinimise: () => invoke<void>("window_minimise"),
  /** Resolves true when the window is now maximised. */
  windowToggleMaximise: () => invoke<boolean>("window_toggle_maximise"),
  /** Hides to the tray; Quit is in the tray. */
  windowClose: () => invoke<void>("window_close"),

  /** A test toast; says whether Windows showed it or it was held. */
  toastTest: () => invoke<ToastOutcome>("toast_test"),

  /** Mute and do not disturb now; changes arrive as `quiet` events. */
  getQuiet: () => invoke<Quiet>("get_quiet"),
  /** Mute: no capture and no speech until unmuted. Typing still works. */
  setMuted: (on: boolean) => invoke<Quiet>("set_muted", { on }),
  /** Do not disturb: toasts are held and the pill stays hidden. */
  setDoNotDisturb: (on: boolean) => invoke<Quiet>("set_do_not_disturb", { on }),
  quit: () => invoke<void>("quit"),
};

/** Run a command that may not exist yet; resolves false instead of throwing. */
export async function soft(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
}
