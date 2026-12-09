// `{value, at, rate}` (plugin-ui.md 4.4): moving values are drawn from the last value the core
// sent, so playback and timers move without a refetch every second.

import type { Moving } from "../../contracts/controls.ts";

/** The value now, kept within `[min, max]`. An unreadable `at` holds the value still. */
export function valueAt(m: Moving, now: number, min = 0, max = Number.POSITIVE_INFINITY): number {
  const at = Date.parse(m.at);
  const moved = Number.isFinite(at) ? m.value + (m.rate * (now - at)) / 1000 : m.value;
  return Math.min(max, Math.max(min, moved));
}

export function current(v: number | Moving, now: number, max?: number): number {
  return typeof v === "number" ? v : valueAt(v, now, 0, max);
}

/** `6:12`, `1:02:05`: whole seconds, rounded down. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function hasMoving(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasMoving);
  if (value === null || typeof value !== "object") return false;
  if ("rate" in value && "at" in value && "value" in value) return true;
  return Object.values(value).some(hasMoving);
}
