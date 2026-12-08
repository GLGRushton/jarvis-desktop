// The window's live state, fed by the shell's events. A plain reducer (tested in desk.test.ts) plus
// a tiny store, so every view, including the pill, summon bar and flyout, reads the same thing.

import type { Status, TurnUpdate, UpdateEvent, VoicePhase, WakeIndicator } from "../shell/types";

export interface Line {
  id: number;
  who: "you" | "jarvis" | "failed";
  text: string;
  at: number;
  via: "voice" | "typed";
}

export interface DeskState {
  /** Null until the shell has answered `get_status`. */
  status: Status | null;
  voice: VoicePhase;
  wake: WakeIndicator;
  update: UpdateEvent | null;
  /** This session's conversation, oldest first, at most {@link MAX_LINES}. */
  lines: Line[];
  /** When the voice phase last changed. */
  voiceAt: number;
  /** A typed line waiting for its reply, so a "heard" echo of it is not shown twice. */
  typedPending: string | null;
  muted: boolean;
  doNotDisturb: boolean;
  /** A hold-to-talk button is down in this window. */
  holding: boolean;
  nextId: number;
}

export const MAX_LINES = 60;

export const initialDesk: DeskState = {
  status: null,
  voice: "idle",
  wake: "off",
  update: null,
  lines: [],
  voiceAt: 0,
  typedPending: null,
  muted: false,
  doNotDisturb: false,
  holding: false,
  nextId: 1,
};

export type DeskEvent =
  | { type: "status"; status: Status }
  | { type: "voice"; phase: VoicePhase; at: number }
  | { type: "turn"; turn: TurnUpdate; at: number }
  | { type: "typed"; text: string; at: number }
  | { type: "typed_failed"; message: string; at: number }
  | { type: "wake"; wake: WakeIndicator }
  | { type: "update"; update: UpdateEvent }
  | { type: "update_dismissed" }
  | { type: "muted"; on: boolean }
  | { type: "do_not_disturb"; on: boolean }
  | { type: "quiet"; muted: boolean; doNotDisturb: boolean }
  | { type: "holding"; on: boolean }
  | { type: "clear_conversation" };

function push(state: DeskState, line: Omit<Line, "id">): DeskState {
  const lines = [...state.lines, { ...line, id: state.nextId }];
  return { ...state, lines: lines.slice(-MAX_LINES), nextId: state.nextId + 1 };
}

const VOICE_PHASES: readonly VoicePhase[] = ["idle", "listening", "thinking", "speaking"];

export function reduce(state: DeskState, ev: DeskEvent): DeskState {
  switch (ev.type) {
    case "status":
      return { ...state, status: ev.status };
    case "voice":
      if (!VOICE_PHASES.includes(ev.phase)) return state;
      return { ...state, voice: ev.phase, voiceAt: ev.at };
    case "typed":
      return {
        ...push(state, { who: "you", text: ev.text, at: ev.at, via: "typed" }),
        typedPending: ev.text,
      };
    case "typed_failed":
      return {
        ...push(state, { who: "failed", text: ev.message, at: ev.at, via: "typed" }),
        typedPending: null,
      };
    case "turn": {
      const t = ev.turn;
      if (t.kind === "heard") {
        if (state.typedPending !== null && t.text.trim() === state.typedPending.trim()) return state;
        return push(state, { who: "you", text: t.text, at: ev.at, via: "voice" });
      }
      if (t.kind === "reply") {
        const via = state.typedPending !== null ? "typed" : "voice";
        return { ...push(state, { who: "jarvis", text: t.text, at: ev.at, via }), typedPending: null };
      }
      return {
        ...push(state, {
          who: "failed",
          text: t.code,
          at: ev.at,
          via: state.typedPending !== null ? "typed" : "voice",
        }),
        typedPending: null,
      };
    }
    case "wake":
      return { ...state, wake: ev.wake };
    case "update":
      return { ...state, update: ev.update };
    case "update_dismissed":
      return { ...state, update: null };
    case "muted":
      return { ...state, muted: ev.on };
    case "do_not_disturb":
      return { ...state, doNotDisturb: ev.on };
    case "quiet":
      if (state.muted === ev.muted && state.doNotDisturb === ev.doNotDisturb) return state;
      return { ...state, muted: ev.muted, doNotDisturb: ev.doNotDisturb };
    case "holding":
      return state.holding === ev.on ? state : { ...state, holding: ev.on };
    case "clear_conversation":
      return { ...state, lines: [], typedPending: null };
    default:
      return state;
  }
}

type Listener = () => void;

export class Store<S, E> {
  private state: S;
  private listeners = new Set<Listener>();
  private readonly reducer: (s: S, e: E) => S;

  constructor(initial: S, reducer: (s: S, e: E) => S) {
    this.state = initial;
    this.reducer = reducer;
  }

  get = (): S => this.state;

  dispatch = (ev: E): void => {
    const next = this.reducer(this.state, ev);
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) l();
  };

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
}

export const desk = new Store<DeskState, DeskEvent>(initialDesk, reduce);
