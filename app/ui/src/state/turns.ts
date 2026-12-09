// Turns as people read them: who, where, whether it worked, and turns gathered into conversations.
// Pure (tested in turns.test.ts). The core's turn rows carry no thread id, so a conversation is a
// run of turns from the same place with no long pause, which is how people remember them.

import type { Turn, TurnDetail } from "../data/types";

export interface Thread {
  /** The first turn's id, so a link to a conversation is stable as it grows. */
  id: string;
  /** Oldest first. */
  turns: Turn[];
  first: Turn;
  last: Turn;
  /** "Evening at the desk", "Kitchen, this morning", or the first words said. */
  title: string;
}

/** A pause longer than this starts a new conversation. */
export const PAUSE_MS = 20 * 60_000;

export function failed(t: Pick<Turn, "status">): boolean {
  return t.status === "error" || t.status === "abandoned";
}

export function whoWord(t: Pick<Turn, "principal">): string {
  switch (t.principal) {
    case "owner":
      return "You";
    case "household":
      return "Household";
    case "unattended":
      return "Scheduled";
    default:
      return "Unknown voice";
  }
}

/** A Home Assistant area id as a room name: `living_room` → "Living room". */
export function roomName(area: string): string {
  const words = area.replace(/[_-]+/g, " ").trim();
  return words.length === 0 ? area : `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}`;
}

/** Where a turn came from, in a word or two. */
export function placeWord(t: Pick<Turn, "room" | "source">): string {
  if (t.room) return roomName(t.room);
  if (t.source === "ha_session") return "App";
  if (t.source === "schedule") return "Schedule";
  if (t.source === "satellite") return "A house speaker";
  if (t.source === "ui") return "A screen";
  return t.source.replace(/_/g, " ");
}

const place = (t: Turn) => `${t.source}|${t.room ?? ""}`;

function partOfDay(ms: number): string {
  const h = new Date(ms).getHours();
  if (h < 5) return "Late night";
  if (h < 12) return "Morning";
  if (h < 17) return "Afternoon";
  if (h < 22) return "Evening";
  return "Late evening";
}

function titleOf(turns: readonly Turn[]): string {
  const first = turns[0];
  if (!first) return "Conversation";
  if (turns.length === 1) {
    if (first.wordsPrivate) return `${whoWord(first)}'s words are private`;
    return first.said ?? (first.source === "schedule" ? "Scheduled" : "Conversation");
  }
  const where = first.room
    ? `in the ${roomName(first.room).toLowerCase()}`
    : first.source === "ha_session"
      ? "in the app"
      : `by ${placeWord(first).toLowerCase()}`;
  return `${partOfDay(first.startedMs)} ${where}`;
}

/** Turns gathered into conversations: newest conversation first, oldest turn first inside. */
export function threads(turns: readonly Turn[]): Thread[] {
  const sorted = [...turns].sort((a, b) => a.startedMs - b.startedMs);
  const open = new Map<string, Turn[]>();
  const all: Turn[][] = [];
  for (const t of sorted) {
    const key = place(t);
    const run = open.get(key);
    const last = run?.[run.length - 1];
    // A private turn is its own conversation: nothing of it is shown beside other people's words.
    if (run && last && !t.wordsPrivate && !last.wordsPrivate && t.startedMs - last.startedMs <= PAUSE_MS) {
      run.push(t);
    } else {
      const fresh = [t];
      open.set(key, fresh);
      all.push(fresh);
    }
  }
  return all
    .map((list) => {
      const first = list[0] as Turn;
      const last = list[list.length - 1] as Turn;
      return { id: first.id, turns: list, first, last, title: titleOf(list) };
    })
    .sort((a, b) => b.last.startedMs - a.last.startedMs);
}

/** The thread holding turn `id`, if any. */
export function threadOf(list: readonly Thread[], id: string | null): Thread | undefined {
  if (!id) return undefined;
  return list.find((th) => th.id === id || th.turns.some((t) => t.id === id));
}

/** Tools a turn called, from its spans (`execute_tool <name>`), in order, each once. */
export function toolsOf(d: Pick<TurnDetail, "spans">): string[] {
  const out: string[] = [];
  for (const s of d.spans) {
    const name = s.tool ?? (s.name.startsWith("execute_tool ") ? s.name.slice(13) : null);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** What was said and answered, from a turn's page (its `jarvis.content` spans, in order). */
export function wordsOf(d: Pick<TurnDetail, "spans" | "content" | "contentVisible">): {
  said: string | null;
  reply: string | null;
} {
  if (!d.contentVisible) return { said: null, reply: null };
  const kinds = d.spans
    .filter((s) => s.name === "jarvis.content")
    .map((s) => {
      try {
        const k = (JSON.parse(s.attrs ?? "{}") as Record<string, unknown>)["jarvis.content.kind"];
        return typeof k === "string" ? k : null;
      } catch {
        return null;
      }
    });
  const texts = d.content.filter((c) => c.span === "jarvis.content").map((c) => c.text);
  const find = (kind: string) => {
    const i = kinds.indexOf(kind);
    return i >= 0 ? (texts[i] ?? null) : null;
  };
  return { said: find("transcript"), reply: find("reply") };
}
