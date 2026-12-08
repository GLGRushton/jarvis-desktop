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
  if (name.startsWith("chat ")) return "model";
  if (name.startsWith("execute_tool") || name === "jarvis.prefetch") return "tool";
  if (name.startsWith("jarvis.policy") || name === "jarvis.approval") return "policy";
  if (name.startsWith("jarvis.actuation")) return "house";
  if (name.startsWith("tts") || name.includes("speech")) return "speech";
  return "other";
}

/** Depth-first order (children after their parent, by start time), with positions. */
export function waterfall(spans: readonly Span[]): { bars: Bar[]; totalMs: number } {
  if (spans.length === 0) return { bars: [], totalMs: 0 };
  const start = Math.min(...spans.map((s) => s.start_ms));
  const end = Math.max(...spans.map((s) => s.end_ms));
  const total = Math.max(1, end - start);
  const ids = new Set(spans.map((s) => s.span_id));
  const children = new Map<string | null, Span[]>();
  for (const s of spans) {
    const parent = s.parent_span_id && ids.has(s.parent_span_id) ? s.parent_span_id : null;
    const list = children.get(parent) ?? [];
    list.push(s);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.start_ms - b.start_ms);
  const bars: Bar[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const s of children.get(parent) ?? []) {
      if (seen.has(s.span_id)) continue;
      seen.add(s.span_id);
      bars.push({
        span: s,
        depth,
        kind: kindOf(s.name),
        left: (s.start_ms - start) / total,
        width: Math.max(0.004, (s.end_ms - s.start_ms) / total),
        durationMs: s.end_ms - s.start_ms,
      });
      walk(s.span_id, depth + 1);
    }
  };
  walk(null, 0);
  return { bars, totalMs: end - start };
}

/** Median and 95th percentile of first-speech times, in ms (null when there are none). */
export function percentiles(turns: readonly Turn[]): { p50: number | null; p95: number | null } {
  const xs = turns
    .map((t) => t.first_speakable_ms)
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
