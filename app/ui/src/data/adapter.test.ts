import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreError, coreGet, describeCoreError, onCoreChanged, toCoreError, touches } from "./adapter";
import { CoreCache } from "./cache";
import { fixtureCoreGet } from "./fixtures";
import { ROUTES, topicOf, turnRoute } from "./routes";

type Handler = (e: { payload: unknown }) => void;

function fakeTauri(answer: (cmd: string, args?: Record<string, unknown>) => unknown) {
  const handlers = new Map<string, Handler>();
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => answer(cmd, args));
  window.__TAURI__ = {
    core: { invoke: invoke as never },
    event: {
      listen: (async (event: string, h: Handler) => {
        handlers.set(event, h);
        return () => handlers.delete(event);
      }) as never,
    },
  };
  return { invoke, emit: (event: string, payload: unknown) => handlers.get(event)?.({ payload }) };
}

afterEach(() => {
  delete window.__TAURI__;
});

describe("coreGet", () => {
  it("calls core_get with the route and maps the answer", async () => {
    const { invoke } = fakeTauri(() => ({ data: { ok: 1 }, fetched_at_ms: 1234, stale: true }));
    const r = await coreGet<{ ok: number }>(ROUTES.approvals);
    expect(invoke).toHaveBeenCalledWith("core_get", { route: "/api/v1/approvals" });
    expect(r).toEqual({ data: { ok: 1 }, fetchedAtMs: 1234, stale: true, staleReason: null });
  });

  it("carries why an answer is stale", async () => {
    fakeTauri(() => ({ data: 1, fetched_at_ms: 1, stale: true, stale_reason: "core_unavailable" }));
    expect((await coreGet("/api/v1/health")).staleReason).toBe("core_unavailable");
    fakeTauri(() => ({ data: 1, fetched_at_ms: 1, stale: false, stale_reason: null }));
    expect((await coreGet("/api/v1/health")).staleReason).toBeNull();
  });

  it.each([
    "signed_out",
    "not_allowed",
    "core_unavailable",
    "unreachable",
    "route_refused",
    "not_found",
    "core_error",
  ] as const)("turns the shell's %s into a CoreError", async (code) => {
    fakeTauri(() => {
      throw code;
    });
    await expect(coreGet("/api/v1/health")).rejects.toMatchObject({ name: "CoreError", code });
  });

  it("calls anything else unknown, and refuses an answer without data", async () => {
    expect(toCoreError("disk on fire").code).toBe("unknown");
    expect(toCoreError(new Error("unreachable: timed out")).code).toBe("unreachable");
    fakeTauri(() => ({ nope: true }));
    await expect(coreGet("/api/v1/health")).rejects.toMatchObject({ code: "unknown" });
  });

  it("has words for every code", () => {
    for (const c of [
      "signed_out",
      "not_allowed",
      "core_unavailable",
      "unreachable",
      "route_refused",
      "not_found",
      "core_error",
      "unknown",
    ] as const) {
      expect(describeCoreError(c).title.length).toBeGreaterThan(0);
    }
  });
});

describe("core_changed", () => {
  it("passes on topics and ignores empty ones", async () => {
    const { emit } = fakeTauri(() => null);
    const seen: string[][] = [];
    const stop = onCoreChanged((t) => seen.push(t));
    await Promise.resolve();
    emit("core_changed", { topics: ["approvals"] });
    emit("core_changed", { topics: [] });
    emit("core_changed", {});
    expect(seen).toEqual([["approvals"]]);
    stop();
  });

  it("matches topics, with * matching all", () => {
    expect(touches(["approvals"], "approvals")).toBe(true);
    expect(touches(["turns"], "approvals")).toBe(false);
    expect(touches(["*"], "budget")).toBe(true);
  });
});

describe("routes", () => {
  it("live under the core's API, one topic each", () => {
    expect(topicOf(ROUTES.approvals)).toBe("approvals");
    expect(topicOf(ROUTES.turns)).toBe("turns");
    expect(topicOf(turnRoute("abc"))).toBe("turns");
    expect(topicOf(ROUTES.catalog)).toBe("plugins_changed");
    expect(topicOf(`${ROUTES.turns}?before=5`)).toBe("turns");
    expect(topicOf(ROUTES.whoami)).toBe("whoami");
    expect(topicOf(ROUTES.memory)).toBe("memory");
    expect(turnRoute("a/b")).toBe("/api/v1/turn/a%2Fb");
  });
});

describe("CoreCache", () => {
  const ok = (data: unknown, stale = false) => ({ data, fetchedAtMs: 1, stale, staleReason: null });

  it("loads on first subscribe and shares one request", async () => {
    const fetcher = vi.fn(async () => ok(1));
    const cache = new CoreCache(fetcher as never);
    const a = vi.fn();
    cache.subscribe("/api/v1/budget", a);
    cache.subscribe("/api/v1/budget", vi.fn());
    await cache.load("/api/v1/budget");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.get("/api/v1/budget").result?.data).toBe(1);
    expect(a).toHaveBeenCalled();
  });

  it("keeps the last good answer when a reload fails", async () => {
    let n = 0;
    const cache = new CoreCache((async () => {
      n += 1;
      if (n > 1) throw new CoreError("unreachable");
      return ok("first");
    }) as never);
    await cache.load("/api/v1/health");
    await cache.load("/api/v1/health");
    const e = cache.get("/api/v1/health");
    expect(e.result?.data).toBe("first");
    expect(e.error?.code).toBe("unreachable");
    expect(e.loading).toBe(false);
  });

  it("reloads only watched routes whose topic changed", () => {
    const cache = new CoreCache((async () => ok(0)) as never);
    const stopA = cache.subscribe(ROUTES.approvals, () => {});
    cache.subscribe(ROUTES.turns, () => {});
    cache.subscribe(turnRoute("t1"), () => {});
    expect(cache.invalidate(["turns"]).sort()).toEqual(["/api/v1/turn/t1", "/api/v1/turns"]);
    expect(cache.invalidate(["approvals"])).toEqual(["/api/v1/approvals"]);
    stopA();
    expect(cache.invalidate(["approvals"])).toEqual([]);
    expect(cache.invalidate(["*"]).length).toBe(2);
  });
});

describe("fixture core", () => {
  it("answers like the shell, including errors and stale", async () => {
    const r = await fixtureCoreGet(ROUTES.whoami, new URLSearchParams("who=member&stale=1"));
    expect(r.stale).toBe(true);
    expect(r.data).toMatchObject({ isOwner: false });
    expect(r.stale_reason).toBe("unreachable");
    await expect(fixtureCoreGet(ROUTES.memory, new URLSearchParams())).rejects.toBe("not_found");
    await expect(fixtureCoreGet("/api/v1/budget", new URLSearchParams("core=signed_out"))).rejects.toBe(
      "signed_out",
    );
  });

  it("shows a member only her own approvals and not the owner's words", async () => {
    const q = new URLSearchParams("who=member");
    const a = (await fixtureCoreGet(ROUTES.approvals, q)).data as { approvals: unknown[] };
    expect(a.approvals).toHaveLength(1);
    const t = (await fixtureCoreGet(ROUTES.turns, q)).data as {
      turns: { principal: string; transcript?: string | null; reply?: string | null }[];
    };
    const owners = t.turns.filter((x) => x.principal === "owner");
    expect(owners.length).toBeGreaterThan(0);
    for (const turn of owners) {
      expect(turn.transcript ?? null).toBeNull();
      expect(turn.reply ?? null).toBeNull();
    }
  });
});
