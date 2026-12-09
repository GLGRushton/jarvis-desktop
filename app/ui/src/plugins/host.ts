// The renderer's host on the desk (the core's ViewHost, vendor/jarvis-view/web/view/types.ts): the
// renderer draws, this talks to the core. It is the core's own page host (src/web/home/host.ts)
// with the shell in place of the page's same-origin fetch: reads go through `core_get`, a tap
// through `core_act` (the only POST the app makes, decision D100), and pictures through
// `core_image`. Nothing here builds an address from data the core did not send.

import type {
  ArgValue,
  CallAction,
  ImageRef,
  OpenAction,
} from "../../vendor/jarvis-view/contracts/controls.ts";
import type { ActOutcome, ViewHost, ViewLoad } from "../../vendor/jarvis-view/web/view/types.ts";
import { coreGet } from "../data/adapter";
import { shell, type TapBody } from "../shell/commands";
import { viewOf } from "./surface";

export interface HostParts {
  /** GET a core route; resolves its JSON, rejects when it could not be had. */
  read: (route: string) => Promise<unknown>;
  /** POST one tap; resolves the core's answer, rejects when it was refused or failed. */
  tap: (tap: TapBody) => Promise<unknown>;
  /** A fresh idempotency key per tap, 8 to 64 of `[A-Za-z0-9_-]`. */
  key: () => string;
  now: () => number;
  /** The screen's own address, `/ui/v1/view/<plugin>/<commit>/<id>`, to find its siblings. */
  screenUrl: string | null;
  back?: () => void;
  /** A tile's `open`: a screen of its plugin. */
  navigate?: (screen: string) => void;
}

/** The prefix of a picture's address in the page. The image hook swaps it for the picture. */
export const IMAGE_MARK = "jv-image";

/** The core route behind a picture's address in the page, or null when it is not one. */
export function imageRoute(src: string): string | null {
  if (!src.startsWith(`${IMAGE_MARK}/ui/v1/image/`)) return null;
  const route = src.slice(IMAGE_MARK.length);
  return route.includes("..") || route.includes("?") || route.includes("#") ? null : route;
}

export function createHost(p: HostParts): ViewHost {
  const sibling = p.screenUrl === null ? "" : p.screenUrl.slice(0, p.screenUrl.lastIndexOf("/"));
  const parts = sibling.split("/");
  const host: ViewHost = {
    act: (action: CallAction, value?: ArgValue) => act(p, action, value),
    open: async (action: OpenAction): Promise<ViewLoad> => {
      if (sibling === "" || !/^[A-Za-z0-9_.-]{1,64}$/.test(action.open)) return { ok: false };
      const params =
        action.params === undefined ? "" : `?params=${encodeURIComponent(JSON.stringify(action.params))}`;
      try {
        const view = viewOf(await p.read(`${sibling}/${action.open}${params}`));
        return view === null ? { ok: false } : { ok: true, view };
      } catch {
        return { ok: false };
      }
    },
    // A relative path, as the renderer's safePath insists; the image hook loads it through the
    // shell. The core's page builds the same path under its ingress base.
    imageUrl: (ref: ImageRef) => {
      if (sibling === "") return "";
      const kind = "entity" in ref ? "entity" : "asset";
      const id = "entity" in ref ? ref.entity : ref.asset;
      return `${IMAGE_MARK}/ui/v1/image/${parts[4] ?? ""}/${parts[5] ?? ""}/${kind}/${encodeURIComponent(id)}`;
    },
    // A7 asks the desktop to keep the PC awake for store mode; the desk has no such command yet.
    keepAwake: () => () => undefined,
    now: p.now,
  };
  if (p.back) host.back = p.back;
  if (p.navigate) host.navigate = p.navigate;
  return host;
}

/** W-07: post the signed reference unchanged; a reference-less action was never the core's. */
async function act(p: HostParts, action: CallAction, value?: ArgValue): Promise<ActOutcome> {
  if (typeof action.ref !== "string" || action.ref === "") return { ok: false };
  const body: TapBody = { ref: action.ref, key: p.key(), ...(value === undefined ? {} : { value }) };
  try {
    return outcomeOf(await p.tap(body));
  } catch {
    return { ok: false };
  }
}

/** What the core answered a tap: done (with its toast and undo), held for approval, or refused. */
export function outcomeOf(got: unknown): ActOutcome {
  const o = typeof got === "object" && got !== null ? (got as Record<string, unknown>) : {};
  if (o.result === "approval" || o.result === "practice") return { ok: true, result: {} };
  if (o.result !== "done") return { ok: false };
  const toast = typeof o.toast === "string" ? { toast: o.toast } : {};
  const undo = isCall(o.undo) ? { undo: o.undo } : {};
  return { ok: true, result: { ...toast, ...undo } };
}

const isCall = (v: unknown): v is CallAction =>
  typeof v === "object" && v !== null && typeof (v as { call?: unknown }).call === "string";

/** A random idempotency key (24 hex digits). */
export function tapKey(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The desk's own parts: the shell's commands and the wall clock. */
export function deskHost(
  screenUrl: string | null,
  more: Pick<HostParts, "back" | "navigate"> = {},
): ViewHost {
  return createHost({
    read: async (route) => (await coreGet<unknown>(route)).data,
    tap: (t) => shell.coreAct(t),
    key: tapKey,
    now: () => Date.now(),
    screenUrl,
    ...more,
  });
}
