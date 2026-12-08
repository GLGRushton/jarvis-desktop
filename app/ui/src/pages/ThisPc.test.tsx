import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ThisPc, { actionWord, channelOf, outcomeOf, SWITCHES, suggestName, type ThisPcView } from "./ThisPc";

const view = (over: Partial<ThisPcView> = {}): ThisPcView => ({
  switches: { media: false, volume: false, apps: false, lock: false },
  apps: [],
  device_name: "Test PC",
  notify_service: "notify.mobile_app_test_pc",
  channel: "off",
  note: null,
  supported: true,
  recent: [],
  ...over,
});

describe("this pc words", () => {
  it("names every action in the closed set and nothing else", () => {
    for (const a of [
      "media.play_pause",
      "media.next",
      "media.previous",
      "media.stop",
      "volume.up",
      "volume.down",
      "volume.mute",
      "volume.set",
      "app.open",
      "pc.lock",
    ]) {
      expect(actionWord(a)).not.toBe("Something unknown");
    }
    expect(actionWord("unknown")).toBe("Something unknown");
    expect(actionWord("pc.shutdown")).toBe("Something unknown");
  });

  it("says outcomes in words, with the reason", () => {
    expect(outcomeOf({ outcome: "done", reason: null })).toEqual({ tone: "ok", text: "Done" });
    expect(outcomeOf({ outcome: "refused", reason: "switched_off" })).toEqual({
      tone: "warn",
      text: "Refused: switched off here",
    });
    expect(outcomeOf({ outcome: "refused", reason: "not_supported" }).text).toBe(
      "Refused: not supported on this system",
    );
    expect(outcomeOf({ outcome: "failed", reason: "failed" }).tone).toBe("bad");
  });

  it("describes the channel", () => {
    expect(channelOf("off", false).text).toBe("Everything is off");
    expect(channelOf("listening", true).tone).toBe("ok");
    expect(channelOf("error", true).tone).toBe("bad");
  });

  it("suggests a name from the program's file", () => {
    expect(suggestName("C:\\Program Files\\Example\\music_player.exe")).toBe("Music player");
    expect(suggestName("C:\\x\\NOTEPAD.EXE")).toBe("NOTEPAD");
    expect(suggestName("")).toBe("");
  });
});

describe("this pc page", () => {
  afterEach(() => {
    cleanup();
    delete (window as { __TAURI__?: unknown }).__TAURI__;
  });

  function shell(initial: ThisPcView) {
    let current = initial;
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "this_pc_get") return current;
      if (cmd === "this_pc_set") {
        const cap = args?.capability as keyof ThisPcView["switches"];
        current = { ...current, switches: { ...current.switches, [cap]: Boolean(args?.on) } };
        return current;
      }
      throw `unknown command ${cmd}`;
    });
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke },
      event: { listen: async () => () => {} },
    };
    return invoke;
  }

  it("shows every switch off by default and turns one on through the shell", async () => {
    const invoke = shell(view());
    render(<ThisPc />);
    const switches = await screen.findAllByRole("switch");
    expect(switches).toHaveLength(SWITCHES.length);
    for (const s of switches) expect((s as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: /Lock this PC/ }));
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("this_pc_set", { capability: "lock", on: true }),
    );
    await vi.waitFor(() =>
      expect((screen.getByRole("switch", { name: /Lock this PC/ }) as HTMLInputElement).checked).toBe(true),
    );
  });

  it("lists recent outcomes and says when the system cannot act", async () => {
    shell(
      view({
        supported: false,
        recent: [{ seq: 1, at_ms: 0, action: "pc.lock", outcome: "refused", reason: "not_supported" }],
      }),
    );
    render(<ThisPc />);
    expect(await screen.findByText("Refused: not supported on this system")).toBeTruthy();
    expect(screen.getByText(/Not supported on this system/)).toBeTruthy();
  });
});
