// The one door to the Tauri shell. Inside Tauri it uses the global API (`withGlobalTauri`); in a plain
// browser (`pnpm dev`) it talks to the fixture shell instead, so every screen can be built and
// screenshot without the app.

import { mockShell } from "./mock";
import type { ShellEvents } from "./types";

export type Unlisten = () => void;

interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
  event: {
    listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<Unlisten>;
  };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

/** True when the page runs inside the Tauri shell. */
export function inTauri(): boolean {
  return typeof window !== "undefined" && window.__TAURI__ !== undefined;
}

/** Call a shell command. Errors come back as rejected promises carrying the shell's string. */
export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = typeof window === "undefined" ? undefined : window.__TAURI__;
  if (tauri) return tauri.core.invoke<T>(cmd, args);
  return mockShell.invoke<T>(cmd, args);
}

/** Listen to a shell event. Returns a function that stops listening, safe to call at any time. */
export function listen<K extends keyof ShellEvents>(
  event: K,
  handler: (payload: ShellEvents[K]) => void,
): Unlisten {
  const tauri = typeof window === "undefined" ? undefined : window.__TAURI__;
  if (!tauri) return mockShell.listen(event, handler as (p: unknown) => void);
  let stopped = false;
  let stop: Unlisten | undefined;
  tauri.event
    .listen<ShellEvents[K]>(event, (e) => handler(e.payload))
    .then((un) => {
      if (stopped) un();
      else stop = un;
    })
    .catch(() => {
      // Listening is refused only if the capability is missing; the window then shows stale data.
    });
  return () => {
    stopped = true;
    stop?.();
  };
}

/** The error text of a rejected command, as a string. */
export function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return String(err);
}
