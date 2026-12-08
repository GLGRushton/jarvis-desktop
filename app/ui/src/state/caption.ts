// What the Lumen shows: one of eight states, its label, and the live caption under it. Pure, so the
// rules are tested (caption.test.ts) and the Home stage, simple mode and the pill agree.

import type { Status, VoicePhase, WakeIndicator } from "../shell/types";
import type { Line } from "./desk";

export type OrbState = "idle" | "listening" | "thinking" | "speaking" | "held" | "muted" | "error" | "safe";

export interface CaptionInput {
  status: Status | null;
  voice: VoicePhase;
  wake: WakeIndicator;
  muted: boolean;
  safeMode: boolean;
  /** The most urgent pending approval waiting on this person, if any. */
  held: { summary: string } | null;
  lines: readonly Line[];
  /** The talk hotkey (push-to-talk, which toggles: D9), when registered. */
  hotkey: string | null;
  /** True while a hold-to-talk button is held down (the summon bar, Home). */
  holding?: boolean;
  now: number;
  /** How the owner is addressed ("sir"), or a first name; null for none. */
  address: string | null;
}

export interface Caption {
  state: OrbState;
  label: string;
  caption: string;
  /** The caption is Jarvis's own words (shown in the voice face). */
  spoken: boolean;
}

/** A reply stays under the orb this long after he stops speaking. */
export const REPLY_LINGER_MS = 20_000;

const ERROR_LABEL: Partial<Record<Status, string>> = {
  unreachable: "Can't reach the house",
  certificate_refused: "The house turned this PC away",
  signed_out: "Signed out",
  not_set_up: "Not set up yet",
};

/** Words for a failed turn's code. */
export function failureText(code: string): string {
  const c = code.toLowerCase();
  if (c.includes("timeout") || c.includes("timed_out"))
    return "That took too long, so I stopped. Nothing was changed.";
  if (c.includes("no_speech") || c.includes("stt")) return "I didn't catch that. Try again?";
  if (c.includes("not_connected") || c.includes("unreachable")) return "I can't reach the house just now.";
  if (c === "muted") return "The microphone is muted. Unmute it to talk; typing still works.";
  if (c.includes("mic") || c.includes("audio")) return "The microphone isn't working.";
  return "That didn't go through.";
}

function lastOf(lines: readonly Line[], who: Line["who"]): Line | undefined {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]?.who === who) return lines[i];
  return undefined;
}

function hint(input: CaptionInput): string {
  const key = input.hotkey ? input.hotkey.replace(/\+/g, " ") : null;
  if (input.wake !== "off" && key) return `Say "Hey Jarvis", or press ${key}.`;
  if (input.wake !== "off") return `Say "Hey Jarvis", or type below.`;
  if (key) return `Press ${key} to talk, press again to send. Or type below.`;
  return "Type below to ask Jarvis.";
}

export function caption(input: CaptionInput): Caption {
  const last = input.lines[input.lines.length - 1];
  const sir = input.address ? `, ${input.address}` : "";

  if (input.voice === "listening") {
    return {
      state: "listening",
      label: "Listening",
      // Hold-to-talk ends on release; the talk hotkey and the Talk button toggle (D9).
      caption: input.holding ? "Go ahead. Let go to send." : "Go ahead. Press again to send.",
      spoken: false,
    };
  }
  if (input.voice === "thinking") {
    const heard = lastOf(input.lines, "you");
    return {
      state: "thinking",
      label: "Thinking",
      caption: heard && last?.who === "you" ? `“${heard.text}”` : "One moment.",
      spoken: false,
    };
  }
  if (input.voice === "speaking") {
    const reply = lastOf(input.lines, "jarvis");
    return { state: "speaking", label: "Speaking", caption: reply?.text ?? "", spoken: true };
  }

  const errorLabel = input.status ? ERROR_LABEL[input.status] : undefined;
  if (errorLabel) {
    const detail =
      input.status === "unreachable"
        ? "Home Assistant isn't answering. Jarvis Desk keeps trying."
        : input.status === "certificate_refused"
          ? "Away from home, this PC needs its certificate."
          : input.status === "signed_out"
            ? "Sign in again to talk to Jarvis."
            : "Add the house's address to begin.";
    return { state: "error", label: errorLabel, caption: detail, spoken: false };
  }

  if (last && input.now - last.at < REPLY_LINGER_MS) {
    if (last.who === "failed")
      return { state: "idle", label: "Standing by", caption: failureText(last.text), spoken: false };
    if (last.who === "jarvis")
      return { state: "idle", label: "Standing by", caption: last.text, spoken: true };
  }

  if (input.safeMode) {
    return {
      state: "safe",
      label: "Safe mode",
      caption: `Stock assistant only${sir}. Lights and music still work.`,
      spoken: true,
    };
  }
  if (input.muted)
    return { state: "muted", label: "Muted", caption: "Microphone off. Typing still works.", spoken: false };
  if (input.held) {
    return {
      state: "held",
      label: "Waiting for your approval",
      caption: `${input.held.summary} needs your yes, here or on your phone.`,
      spoken: false,
    };
  }
  if (input.status === "connecting")
    return { state: "idle", label: "Connecting", caption: "Finding the house…", spoken: false };
  return { state: "idle", label: "Standing by", caption: hint(input), spoken: false };
}
