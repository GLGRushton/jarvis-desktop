// The window's only way to read the core: the shell command `core_get(route)` (card D-6), which
// fetches the core's JSON through Home Assistant ingress as the signed-in person, and the
// `core_changed {topics}` event, which says what to fetch again. Outside Tauri the fixture shell
// answers instead (see shell/mock.ts).

import { invoke, listen, type Unlisten } from "../shell/bridge";

/** Why a read failed, as the shell says it. Anything else is `unknown`. */
export type CoreErrorCode =
  | "signed_out"
  | "not_allowed"
  | "core_unavailable"
  | "unreachable"
  /** The shell refused the route before asking (not on its allow-list, D21). A bug here, not the house. */
  | "route_refused"
  /** 404: the core has no JSON twin for this page yet. Shown as "Not available yet", not an error. */
  | "not_found"
  /** Anything else the core answered, or an answer that was not JSON. */
  | "core_error"
  | "unknown";

const KNOWN: readonly CoreErrorCode[] = [
  "signed_out",
  "not_allowed",
  "core_unavailable",
  "unreachable",
  "route_refused",
  "not_found",
  "core_error",
];

export class CoreError extends Error {
  readonly code: CoreErrorCode;
  constructor(code: CoreErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
    this.name = "CoreError";
  }
}

/** Map whatever the shell rejected with to a known code. */
export function toCoreError(err: unknown): CoreError {
  if (err instanceof CoreError) return err;
  const text = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
  const code = KNOWN.find((k) => text === k || text.startsWith(`${k}:`)) ?? "unknown";
  return new CoreError(code, text);
}

export interface CoreResult<T> {
  data: T;
  /** When the shell fetched it (its cache may answer while the house is away). */
  fetchedAtMs: number;
  /** True when the shell answered from its cache because the house could not be asked. */
  stale: boolean;
  /** Why it is stale: the error code the live read hit (`unreachable`, `core_unavailable`). */
  staleReason: CoreErrorCode | null;
}

interface Wire {
  data: unknown;
  fetched_at_ms: number;
  stale: boolean;
  stale_reason?: string | null;
}

function isWire(v: unknown): v is Wire {
  return typeof v === "object" && v !== null && "data" in v && "fetched_at_ms" in v;
}

/** Read one route. Rejects with a {@link CoreError}. */
export async function coreGet<T>(route: string): Promise<CoreResult<T>> {
  let answer: unknown;
  try {
    answer = await invoke<unknown>("core_get", { route });
  } catch (err) {
    throw toCoreError(err);
  }
  if (!isWire(answer)) throw new CoreError("unknown", "The shell's answer had no data.");
  const stale = Boolean(answer.stale);
  const staleReason = stale && answer.stale_reason ? toCoreError(answer.stale_reason).code : null;
  return { data: answer.data as T, fetchedAtMs: Number(answer.fetched_at_ms), stale, staleReason };
}

/** Called with the changed topics each time the core says something changed. */
export function onCoreChanged(handler: (topics: string[]) => void): Unlisten {
  return listen("core_changed", (payload) => {
    const topics = Array.isArray(payload?.topics) ? payload.topics.map(String) : [];
    if (topics.length > 0) handler(topics);
  });
}

/** Whether a change to `topics` means `topic` must be fetched again. */
export function touches(topics: readonly string[], topic: string): boolean {
  return topics.includes("*") || topics.includes(topic);
}

/** Words for an error, and the one way forward the window offers. */
export function describeCoreError(code: CoreErrorCode): { title: string; detail: string } {
  switch (code) {
    case "signed_out":
      return { title: "Signed out", detail: "Sign in again to see this." };
    case "not_allowed":
      return { title: "Not yours to see", detail: "The house shows this page to the owner only." };
    case "core_unavailable":
      return {
        title: "Jarvis isn't answering",
        detail: "Home Assistant is up, but Jarvis's own service did not answer. It may be restarting.",
      };
    case "unreachable":
      return {
        title: "Can't reach the house",
        detail: "Home Assistant did not answer. Jarvis Desk keeps trying.",
      };
    case "not_found":
      return {
        title: "Not available yet",
        detail: "Jarvis doesn't share this yet. It appears here by itself when he does.",
      };
    case "route_refused":
      return {
        title: "Jarvis Desk can't open this",
        detail:
          "This page asked for something the app is not allowed to read. Updating Jarvis Desk should fix it.",
      };
    case "core_error":
      return { title: "Jarvis answered oddly", detail: "That could not be read. Try again in a moment." };
    default:
      return { title: "Something went wrong", detail: "That could not be read. Try again in a moment." };
  }
}
