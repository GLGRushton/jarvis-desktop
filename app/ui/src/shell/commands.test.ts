// Every command the window calls must be registered in the shell (app/src-tauri/src/main.rs,
// `generate_handler!`), with the argument names the Rust function takes. The UI and the shell were
// built in parallel once and drifted (`open_main` against `open_main_at`); this keeps them together.

import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
vi.mock("./bridge", () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    calls.push(args ? { cmd, args } : { cmd });
    return undefined;
  }),
}));

const { shell } = await import("./commands");

// The shell's sources, as text (Vite's raw import; no Node APIs needed).
const RUST = import.meta.glob("../../../src-tauri/src/*.rs", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const rust = (file: string): string => {
  const text = RUST[`../../../src-tauri/src/${file}`];
  if (text === undefined) throw new Error(`no ${file} in app/src-tauri/src`);
  return text;
};
const main = rust("main.rs");
const handler = main.slice(
  main.indexOf("generate_handler!["),
  main.indexOf("])", main.indexOf("generate_handler![")),
);
/** `module::name` for every registered command. */
const registered = new Map(
  [...handler.matchAll(/(\w+)::(\w+)/g)].map((m) => [m[2] ?? "", m[1] ?? ""] as const),
);

/** The argument names of a `#[tauri::command]` fn, without the ones Tauri injects. */
function rustArgs(name: string): string[] {
  const module = registered.get(name);
  const file = rust(`${module}.rs`);
  const at = file.search(new RegExp(`#\\[tauri::command\\]\\s*pub (async )?fn ${name}\\(`));
  if (at < 0) throw new Error(`${name} is not a #[tauri::command] in ${module}.rs`);
  const open = file.indexOf("(", at);
  const close = file.indexOf(")", open);
  let params = file.slice(open + 1, close);
  // Drop generic arguments (`State<'_, QuietState>`) so their commas do not split a parameter.
  while (/<[^<>]*>/.test(params)) params = params.replace(/<[^<>]*>/g, "");
  return params
    .split(",")
    .map((p: string) => p.trim())
    .filter((p: string) => p && !/:\s*(AppHandle|State|tauri::State|WebviewWindow|Window)\s*$/.test(p))
    .map((p: string) => p.split(":")[0]?.trim() ?? "")
    .filter(Boolean);
}

/** Sample arguments for each wrapper, so every one of them can be called. */
const SAMPLE: Partial<Record<keyof typeof shell, unknown[]>> = {
  sendText: ["hello"],
  saveSettings: [{}],
  signInWithToken: ["test-token-not-real"],
  setWakeWord: [true],
  openHousePage: ["/approvals/x"],
  setHotkeys: ["Ctrl+Alt+J", null],
  talkHold: [true],
  openMainAt: ["/home"],
  setMuted: [true],
  setDoNotDisturb: [false],
  coreAct: [{ ref: "v1.test-payload.test-signature", key: "test-key-0001" }],
  coreImage: ["/ui/v1/image/media/f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7/asset/cover"],
};

beforeEach(() => {
  calls.length = 0;
});

describe("shell commands", () => {
  const names = Object.keys(shell) as (keyof typeof shell)[];

  it.each(names)("%s calls a command the shell registers, with its argument names", async (name) => {
    const fn = shell[name] as (...a: unknown[]) => Promise<unknown>;
    await fn(...(SAMPLE[name] ?? []));
    const call = calls[0];
    expect(call).toBeDefined();
    if (!call) return;
    expect(registered.has(call.cmd), `${call.cmd} is not in generate_handler!`).toBe(true);
    // Tauri maps snake_case Rust arguments to camelCase keys.
    const camel = rustArgs(call.cmd).map((a) => a.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase()));
    expect(Object.keys(call.args ?? {}).sort()).toEqual(camel.sort());
  });

  it("uses the shell's names for the surfaces, mute, do not disturb and quit", async () => {
    await shell.openMainAt("/approvals/7");
    await shell.summonHide();
    await shell.flyoutHide();
    await shell.setMuted(true);
    await shell.setDoNotDisturb(true);
    await shell.quit();
    await shell.talkHold(false);
    expect(calls.map((c) => c.cmd)).toEqual([
      "open_main_at",
      "summon_hide",
      "flyout_hide",
      "set_muted",
      "set_do_not_disturb",
      "quit",
      "talk_hold",
    ]);
    expect(calls[0]?.args).toEqual({ path: "/approvals/7" });
    expect(calls[6]?.args).toEqual({ pressed: false });
  });
});
