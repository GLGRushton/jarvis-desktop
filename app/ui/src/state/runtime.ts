// Wires the shell's events into the desk store and the core cache. Started once per window.

import { useSyncExternalStore } from "react";
import { now, setClock } from "../clock";
import { coreCache } from "../data/cache";
import { FIXTURE_NOW } from "../data/fixtures";
import { inTauri, listen } from "../shell/bridge";
import { shell } from "../shell/commands";
import { mockShell } from "../shell/mock";
import type { HotkeyStatus, Quiet, WindowMaterial } from "../shell/types";
import { type DeskState, desk } from "./desk";

export interface AppInfo {
  version: string;
  /** The summon hotkey (opens the summon bar), when registered. */
  hotkey: string | null;
  /** The talk hotkey (push-to-talk, toggles: D9), when registered. */
  talkHotkey: string | null;
  attribution: string;
  /** What is behind the main window: Mica on Windows 11, else the page paints its own background. */
  material: WindowMaterial;
}

let info: AppInfo = { version: "", hotkey: null, talkHotkey: null, attribution: "", material: "none" };
const infoListeners = new Set<() => void>();

function setInfo(patch: Partial<AppInfo>): void {
  info = { ...info, ...patch };
  for (const l of infoListeners) l();
}

/** Read the hotkeys again (after Settings changed them). */
export function refreshHotkeys(): void {
  shell
    .getHotkeys()
    .then((h) => setHotkeys(h))
    .catch(() => {
      // An older shell: only the summon label is known.
      shell
        .hotkeyLabel()
        .then((hotkey) => setInfo({ hotkey }))
        .catch(() => {});
    });
}

export function setHotkeys(h: HotkeyStatus): void {
  setInfo({
    hotkey: h.summon.registered ? h.summon.keys : null,
    talkHotkey: h.talk.registered ? h.talk.keys : null,
  });
}

/** The `quiet` payload into the store. */
export function applyQuiet(q: Quiet): void {
  desk.dispatch({ type: "quiet", muted: Boolean(q.muted), doNotDisturb: Boolean(q.do_not_disturb) });
}

let started = false;

/** Start following the shell. Safe to call twice. */
export function startRuntime(): void {
  if (started) return;
  started = true;
  if (!inTauri()) setClock(FIXTURE_NOW);

  listen("status", (status) => {
    const before = desk.get().status;
    desk.dispatch({ type: "status", status });
    // A new sign-in or a reconnect: everything read before may be out of date.
    if (status === "connected" && before !== "connected" && before !== null) coreCache.invalidate(["*"]);
  });
  listen("voice", (phase) => desk.dispatch({ type: "voice", phase, at: now() }));
  listen("turn", (turn) => desk.dispatch({ type: "turn", turn, at: now() }));
  listen("wake", (wake) => desk.dispatch({ type: "wake", wake }));
  listen("update", (update) => desk.dispatch({ type: "update", update }));
  listen("quiet", applyQuiet);
  coreCache.follow();

  shell
    .getStatus()
    .then((status) => desk.dispatch({ type: "status", status }))
    .catch(() => desk.dispatch({ type: "status", status: "unreachable" }));
  shell
    .getSettings()
    .then((s) => desk.dispatch({ type: "wake", wake: s.wake_word ? "listening" : "off" }))
    .catch(() => {});
  shell
    .appVersion()
    .then((version) => setInfo({ version }))
    .catch(() => {});
  refreshHotkeys();
  shell
    .getQuiet()
    .then(applyQuiet)
    .catch(() => {});
  shell
    .windowMaterial()
    .then((material) => setInfo({ material: material === "mica" ? "mica" : "none" }))
    .catch(() => {});
  shell
    .wakeWordAttribution()
    .then((attribution) => setInfo({ attribution }))
    .catch(() => {});

  if (!inTauri()) queueMicrotask(() => mockShell.start());
}

export function useDesk<T>(select: (s: DeskState) => T): T {
  return useSyncExternalStore(
    desk.subscribe,
    () => select(desk.get()),
    () => select(desk.get()),
  );
}

export function useAppInfo(): AppInfo {
  return useSyncExternalStore(
    (l) => {
      infoListeners.add(l);
      return () => infoListeners.delete(l);
    },
    () => info,
    () => info,
  );
}
