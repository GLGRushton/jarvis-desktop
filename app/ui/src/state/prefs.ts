// The window's own preferences, kept in the webview's local storage (nothing secret, nothing the
// shell needs): full or simple mode, and the theme.

import type { WhoAmI } from "../data/types";

export type ModePref = "auto" | "full" | "simple";
export type Mode = "full" | "simple";
export type ThemePref = "dark" | "light" | "auto";

const MODE_KEY = "jarvis-desk.mode";
const THEME_KEY = "jarvis-desk.theme";

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage refused (private mode): the choice lasts until the window closes.
  }
}

export function loadModePref(): ModePref {
  const v = read(MODE_KEY);
  return v === "full" || v === "simple" ? v : "auto";
}

export function saveModePref(p: ModePref): void {
  write(MODE_KEY, p);
}

export function loadThemePref(): ThemePref {
  const v = read(THEME_KEY);
  return v === "light" || v === "auto" ? v : "dark";
}

export function saveThemePref(p: ThemePref): void {
  write(THEME_KEY, p);
}

/**
 * Full or simple. The person's own choice wins. On "auto": the core's per-person `ui_mode` if set,
 * else simple for anyone who is not the owner. Until the house says who this is (or if it cannot),
 * full: the core still refuses what a member may not see, so nothing leaks, and the owner is never
 * locked out of his own pages by a slow answer.
 */
export function resolveMode(pref: ModePref, who: WhoAmI | undefined): Mode {
  if (pref !== "auto") return pref;
  if (!who) return "full";
  if (who.ui_mode === "simple" || who.ui_mode === "full") return who.ui_mode;
  return who.is_owner ? "full" : "simple";
}
