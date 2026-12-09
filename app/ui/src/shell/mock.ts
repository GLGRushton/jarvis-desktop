// The fixture shell: stands in for the Tauri shell when the page runs in a plain browser
// (`pnpm dev`, screenshots). Every command the real shell has answers here with fictional data,
// and a few query parameters put the window in a given state:
//   ?status=signed_out|unreachable|certificate_refused|not_set_up|connecting
//   ?voice=listening|thinking|speaking   ?who=member   ?safe=1   ?update=available|installing
//   ?held=0 (no pending approvals)   ?stale=1 (core answers are stale)   ?core=unreachable|not_allowed
//   ?muted=1   ?dnd=1   ?wake=on   ?plugins=busy|none|broken (plugins/fixtures.ts)

import { fixtureCoreGet } from "../data/fixtures";
import { pluginFixtureAct, pluginFixtureGet, pluginFixtureImage } from "../plugins/fixtures";
import type { HotkeyStatus, Quiet, Settings, Status, UpdateEvent, VoicePhase } from "./types";

type Handler = (payload: unknown) => void;

function params(): URLSearchParams {
  if (typeof window === "undefined") return new URLSearchParams();
  const fromSearch = new URLSearchParams(window.location.search);
  // Hash routes may carry their own query (#/pill?voice=speaking).
  const hashQuery = window.location.hash.split("?")[1];
  if (hashQuery) for (const [k, v] of new URLSearchParams(hashQuery)) fromSearch.set(k, v);
  return fromSearch;
}

const TEST_SETTINGS: Settings = {
  addresses: ["http://192.0.2.10:8123", "https://ha.example.org"],
  pipeline: null,
  client_certificate: null,
  speak_replies: true,
  microphone: null,
  speaker: null,
  wake_word: false,
  wake_sensitivity: 0.5,
};

class MockShell {
  private handlers = new Map<string, Set<Handler>>();
  private settings: Settings = { ...TEST_SETTINGS };
  private timers: ReturnType<typeof setTimeout>[] = [];
  private phase: VoicePhase = "idle";
  private quiet: Quiet | null = null;
  private hotkeys: HotkeyStatus = {
    summon: { keys: "Ctrl+Alt+J", registered: true },
    talk: { keys: "Ctrl+Alt+Space", registered: true },
  };
  private holding = false;
  /** Every command the page called, newest last; screenshots and tests read it. */
  readonly calls: { cmd: string; args?: Record<string, unknown> }[] = [];

  listen(event: string, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  emit(event: string, payload: unknown): void {
    for (const h of this.handlers.get(event) ?? []) h(payload);
  }

  private later(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }

  private setPhase(p: VoicePhase): void {
    this.phase = p;
    this.emit("voice", p);
  }

  private answer(heard: string | null, reply: string): void {
    if (heard) this.emit("turn", { kind: "heard", text: heard });
    this.setPhase("thinking");
    this.later(900, () => {
      this.emit("turn", { kind: "reply", text: reply });
      this.setPhase("speaking");
      this.later(2600, () => this.setPhase("idle"));
    });
  }

  private getQuiet(): Quiet {
    if (!this.quiet) {
      const p = params();
      this.quiet = { muted: p.get("muted") === "1", do_not_disturb: p.get("dnd") === "1" };
    }
    return this.quiet;
  }

  private setQuiet(patch: Partial<Quiet>): Quiet {
    this.quiet = { ...this.getQuiet(), ...patch };
    this.emit("quiet", this.quiet);
    if (this.quiet.muted && this.phase === "listening") this.setPhase("idle");
    return this.quiet;
  }

  async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    this.calls.push(args ? { cmd, args } : { cmd });
    const p = params();
    const result = (v: unknown) => v as T;
    switch (cmd) {
      case "get_status":
        return result((p.get("status") as Status | null) ?? "connected");
      case "get_settings":
        return result({ ...this.settings });
      case "save_settings":
        this.settings = { ...(args?.new as Settings), wake_word: this.settings.wake_word };
        return result(undefined);
      case "send_text": {
        const text = String(args?.text ?? "").trim();
        if (!text) throw "Type something first.";
        this.answer(null, `Done, sir. (Fixture reply to "${text}".)`);
        return result(undefined);
      }
      case "push_to_talk":
        if (this.getQuiet().muted && this.phase === "idle") {
          this.emit("turn", { kind: "failed", code: "muted" });
        } else if (this.phase === "listening") {
          this.answer("turn the snug lamp off", "The snug lamp is off, sir.");
        } else if (this.phase === "speaking") {
          this.setPhase("idle");
        } else {
          this.setPhase("listening");
        }
        return result(undefined);
      case "sign_in":
      case "sign_in_with_token":
        this.later(300, () => this.emit("status", "connected"));
        return result(undefined);
      case "sign_out":
        this.emit("status", "signed_out");
        return result(undefined);
      case "set_wake_word":
        this.settings.wake_word = Boolean(args?.on);
        this.emit("wake", this.settings.wake_word ? "listening" : "off");
        return result(undefined);
      case "wake_word_attribution":
        return result(
          "Wake word models from openWakeWord by David Scripka (https://github.com/dscripka/openWakeWord), licensed CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/). The embedding model is derived from Google's speech_embedding model.",
        );
      case "app_version":
        return result("0.0.0-fixture");
      case "hotkey_label":
        return result(this.hotkeys.summon.registered ? this.hotkeys.summon.keys : null);
      case "get_hotkeys":
        return result(structuredClone(this.hotkeys));
      case "set_hotkeys": {
        const summon = (args?.summon as string | null) || null;
        const talk = (args?.talk as string | null) || null;
        for (const k of [summon, talk]) {
          if (k && !/^(Ctrl|Alt|Shift|Super)\+/i.test(k))
            throw "a hotkey needs Ctrl, Alt, Shift or the Windows key";
        }
        if (summon && talk && summon.toLowerCase() === talk.toLowerCase())
          throw "the summon and talk hotkeys must differ";
        this.hotkeys = {
          summon: { keys: summon, registered: summon !== null },
          talk: { keys: talk, registered: talk !== null },
        };
        return result(structuredClone(this.hotkeys));
      }
      case "talk_hold": {
        const pressed = Boolean(args?.pressed);
        if (pressed && !this.holding) {
          this.holding = true;
          if (this.getQuiet().muted) this.emit("turn", { kind: "failed", code: "muted" });
          else if (this.phase === "idle") this.setPhase("listening");
          else if (this.phase === "speaking") this.setPhase("idle");
        } else if (!pressed && this.holding) {
          this.holding = false;
          if (this.phase === "listening") this.answer("turn the snug lamp off", "The snug lamp is off, sir.");
        }
        return result(undefined);
      }
      case "get_quiet":
        return result({ ...this.getQuiet() });
      case "set_muted":
        return result(this.setQuiet({ muted: Boolean(args?.on) }));
      case "set_do_not_disturb":
        return result(this.setQuiet({ do_not_disturb: Boolean(args?.on) }));
      case "toast_test":
        return result(this.getQuiet().do_not_disturb ? "held" : "not_shown");
      case "window_material":
        return result("none");
      case "window_toggle_maximise":
        return result(false);
      case "check_for_update":
        this.emit("update", { kind: "checking" } satisfies UpdateEvent);
        this.later(600, () => this.emit("update", { kind: "up_to_date" } satisfies UpdateEvent));
        return result(undefined);
      case "install_update":
        this.emit("update", { kind: "installing", version: "0.4.2" } satisfies UpdateEvent);
        return result(undefined);
      case "core_get": {
        const route = String(args?.route ?? "");
        return result(pluginFixtureGet(route, p) ?? (await fixtureCoreGet(route, p)));
      }
      case "core_act":
        return result(pluginFixtureAct(args?.tap));
      case "core_image":
        return result(pluginFixtureImage(String(args?.route ?? "")));
      case "open_house_page":
      case "open_main_at":
      case "summon_hide":
      case "flyout_hide":
      case "window_minimise":
      case "window_close":
      case "quit":
        return result(undefined);
      default:
        throw `unknown command ${cmd}`;
    }
  }

  /** Apply the start-up state the query asks for (after the page has subscribed). */
  start(): void {
    const p = params();
    const voice = p.get("voice") as VoicePhase | null;
    if (voice === "thinking" || voice === "speaking")
      this.emit("turn", { kind: "heard", text: "Is the back door locked?" });
    if (voice === "speaking")
      this.emit("turn", { kind: "reply", text: "It is, and the garden lights are off." });
    if (voice) this.setPhase(voice);
    const update = p.get("update");
    if (update === "available") this.emit("update", { kind: "available", version: "0.4.2" });
    if (update === "installing") this.emit("update", { kind: "installing", version: "0.4.2" });
    if (p.get("wake") === "on") this.emit("wake", "listening");
  }
}

export const mockShell = new MockShell();
