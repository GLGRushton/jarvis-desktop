import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { now } from "../clock";
import { ROUTES } from "../data/routes";
import type { ApprovalsPage, Health, WhoAmI } from "../data/types";
import { useCore } from "../data/useCore";
import { pendingNow, titleOf } from "./approvals";
import { type Caption, caption } from "./caption";
import { loadModePref, type Mode, type ModePref, resolveMode, saveModePref } from "./prefs";
import { useAppInfo, useDesk } from "./runtime";

/** The clock, ticking every `everyMs`. */
export function useNow(everyMs = 1000): number {
  const [t, setT] = useState(now);
  useEffect(() => {
    const id = setInterval(() => setT(now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return t;
}

export function useWho() {
  return useCore<WhoAmI>(ROUTES.whoami);
}

export function usePending(at: number) {
  const entry = useCore<ApprovalsPage>(ROUTES.approvals);
  const pending = useMemo(() => pendingNow(entry.result?.data.approvals ?? [], at), [entry.result, at]);
  return { entry, pending };
}

export function useSafeMode(): boolean {
  const health = useCore<Health>(ROUTES.health);
  return health.result?.data.safeMode === true;
}

let modePref: ModePref = loadModePref();
const modeListeners = new Set<() => void>();

export function setModePref(p: ModePref): void {
  modePref = p;
  saveModePref(p);
  for (const l of modeListeners) l();
}

export function useModePref(): ModePref {
  return useSyncExternalStore(
    (l) => {
      modeListeners.add(l);
      return () => modeListeners.delete(l);
    },
    () => modePref,
    () => modePref,
  );
}

export function useMode(): { mode: Mode; who: WhoAmI | undefined } {
  const pref = useModePref();
  const who = useWho().result?.data;
  return { mode: resolveMode(pref, who), who };
}

/** How Jarvis addresses this person: "sir" for the owner, the first name otherwise. */
export function useAddress(): string | null {
  const who = useWho().result?.data;
  if (!who) return null;
  if (who.isOwner) return "sir";
  return who.name?.split(" ")[0] ?? null;
}

/** The orb's state and caption, from the live voice state and the house. */
export function useCaption(at: number): Caption {
  const status = useDesk((s) => s.status);
  const voice = useDesk((s) => s.voice);
  const wake = useDesk((s) => s.wake);
  const muted = useDesk((s) => s.muted);
  const lines = useDesk((s) => s.lines);
  const holding = useDesk((s) => s.holding);
  const safeMode = useSafeMode();
  const { pending } = usePending(at);
  const { talkHotkey } = useAppInfo();
  const address = useAddress();
  const first = pending[0];
  return caption({
    status,
    voice,
    wake,
    muted,
    safeMode,
    held: first ? { summary: titleOf(first) } : null,
    lines,
    hotkey: talkHotkey,
    holding,
    now: at,
    address,
  });
}

/** True when the window is shorter than `px`, so big things (the orb) can shrink to fit. */
export function useShortWindow(px = 880): boolean {
  const query = `(max-height: ${px}px)`;
  const [short, setShort] = useState(() => globalThis.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = globalThis.matchMedia?.(query);
    if (!m) return;
    const on = () => setShort(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return short;
}
