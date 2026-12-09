// Span waterfall layout for one turn: order, depth, position and kind of each bar. Pure (tested).

import type { Span, Turn } from "../data/types";

export type SpanKind = "root" | "model" | "tool" | "policy" | "house" | "speech" | "other";

export interface Bar {
  span: Span;
  depth: number;
  kind: SpanKind;
  /** Left edge and width as shares of the whole turn, 0 to 1. */
  left: number;
  width: number;
  durationMs: number;
}

export function kindOf(name: string): SpanKind {
  if (name.startsWith("invoke_agent")) return "root";
  if (name === "chat" || name.startsWith("chat ")) return "model";
  if (name.startsWith("execute_tool") || name === "jarvis.prefetch") return "tool";
  if (name.startsWith("jarvis.policy") || name === "jarvis.approval") return "policy";
  if (name.startsWith("jarvis.actuation")) return "house";
  if (name.startsWith("tts") || name.includes("speech")) return "speech";
  return "other";
}

/** Bookkeeping spans the core writes that say nothing about what happened. */
const QUIET = new Set(["jarvis.content", "jarvis.screen"]);

/**
 * The core's spans as bars, in start order. The core sends each span's offset from the turn's
 * start and how long it took (no parent ids), so the turn's own span is the root and everything
 * else sits one level under it.
 */
export function waterfall(spans: readonly Span[]): { bars: Bar[]; totalMs: number } {
  const shown = spans.filter((s) => !QUIET.has(s.name));
  if (shown.length === 0) return { bars: [], totalMs: 0 };
  const start = Math.min(...shown.map((s) => s.offsetMs));
  const end = Math.max(...shown.map((s) => s.offsetMs + s.tookMs));
  const total = Math.max(1, end - start);
  const bars = [...shown]
    .sort((a, b) => a.offsetMs - b.offsetMs || kindRank(a) - kindRank(b))
    .map((s) => ({
      span: s,
      depth: kindOf(s.name) === "root" ? 0 : 1,
      kind: kindOf(s.name),
      left: (s.offsetMs - start) / total,
      width: Math.max(0.004, s.tookMs / total),
      durationMs: s.tookMs,
    }));
  return { bars, totalMs: end - start };
}

const kindRank = (s: Span) => (kindOf(s.name) === "root" ? 0 : 1);

/** Median and 95th percentile of first-speech times, in ms (null when there are none). */
export function percentiles(turns: readonly Turn[]): { p50: number | null; p95: number | null } {
  const xs = turns
    .map((t) => t.firstSpeakableMs)
    .filter((x): x is number => typeof x === "number")
    .sort((a, b) => a - b);
  if (xs.length === 0) return { p50: null, p95: null };
  const at = (q: number) => xs[Math.min(xs.length - 1, Math.max(0, Math.ceil(q * xs.length) - 1))] ?? null;
  return { p50: at(0.5), p95: at(0.95) };
}

export interface Step {
  text: string;
  status: "ok" | "error" | "cancelled";
  durationMs: number;
}

function tidy(name: string): string {
  return name.replace(/^[a-z]+__/, "").replace(/[._]/g, " ");
}

/** One span in plain words, for "What happened, step by step". Null for the turn's own root span. */
export function stepText(s: Span): string | null {
  const kind = kindOf(s.name);
  const ok = s.status === "ok";
  switch (kind) {
    case "root":
      return null;
    case "model":
      if (s.status === "cancelled")
        return "A second model was asked too, and stopped once the first answered";
      return ok ? "Thought it through" : "Thinking it through failed";
    case "tool": {
      const tool = tidy(s.tool ?? s.name.replace(/^execute_tool\s*/, ""));
      return ok ? `Used ${tool}` : `${tool[0]?.toUpperCase() ?? ""}${tool.slice(1)} failed`;
    }
    case "policy":
      return s.name === "jarvis.approval" ? "Asked for a yes" : "Checked it was allowed";
    case "house":
      return ok ? "Changed the house" : "The house didn't change";
    case "speech":
      return "Spoke the reply";
    default:
      return tidy(s.name);
  }
}

/** The turn's spans as plain steps, in order. */
export function plainSteps(spans: readonly Span[]): Step[] {
  return waterfall(spans)
    .bars.map((b) => ({ b, text: stepText(b.span) }))
    .filter((x): x is { b: Bar; text: string } => x.text !== null)
    .map(({ b, text }) => ({
      text,
      status: b.span.status === "ok" ? "ok" : b.span.status === "cancelled" ? "cancelled" : "error",
      durationMs: b.durationMs,
    }));
}
