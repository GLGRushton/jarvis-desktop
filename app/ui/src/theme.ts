import { loadThemePref, saveThemePref, type ThemePref } from "./state/prefs";

/** Put the theme on <html>. A `?theme=` query wins, for screenshots. */
export function applyTheme(pref: ThemePref = loadThemePref()): void {
  const q = new URLSearchParams(window.location.search).get("theme");
  const theme = q === "light" || q === "dark" || q === "auto" ? q : pref;
  document.documentElement.dataset.theme = theme;
}

export function setTheme(pref: ThemePref): void {
  saveThemePref(pref);
  applyTheme(pref);
}
