// The window's core routes must pass the shell's allow-list (decision D21). The allow-list lives in
// Rust (crates/core/src/route.rs, `AllowList::default`); this reads it from there, so a change on
// either side that breaks the other fails here, not silently in the app.

import { describe, expect, it } from "vitest";
import source from "../../../../crates/core/src/route.rs?raw";
import { HOUSE_PAGES, ROUTES, topicOf, turnRoute } from "./routes";

function listAfter(source: string, field: string): string[] {
  const start = source.indexOf(`${field}: s(&[`);
  if (start < 0) throw new Error(`no ${field} list in route.rs`);
  const end = source.indexOf("])", start);
  return [...source.slice(start, end).matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
}

const exact = listAfter(source, "exact");
const prefixes = listAfter(source, "prefixes");
const denied = listAfter(source, "denied");

/** The same rule as `AllowList::check`, for well-formed paths. */
function allowed(route: string): boolean {
  const path = route.split("?")[0] ?? "";
  const bare = path.replace(/\.json$/, "");
  if (denied.some((d) => bare === d || bare.startsWith(`${d}/`))) return false;
  if (["/decide", "/draft", "/edit", "/exit"].some((t) => bare.endsWith(t))) return false;
  return (
    exact.some((e) => path === e || bare === e) ||
    prefixes.some((p) => path.startsWith(p) && path.length > p.length)
  );
}

describe("core routes and the shell's allow-list", () => {
  it("found the allow-list in route.rs", () => {
    expect(exact).toContain("/approvals");
    expect(prefixes).toContain("/api/v1/");
    expect(denied).toContain("/approvals/decide");
  });

  it.each(Object.entries(ROUTES))("allows %s (%s)", (_name, route) => {
    expect(allowed(route)).toBe(true);
  });

  it("allows a turn's trace and the house's own pages", () => {
    expect(allowed(turnRoute("01KCJ8Q3"))).toBe(true);
    expect(allowed(`${ROUTES.turns}?before=1700000000000`)).toBe(true);
    for (const page of [
      HOUSE_PAGES.approval("apr_1"),
      HOUSE_PAGES.approvals,
      HOUSE_PAGES.health,
      HOUSE_PAGES.turn("t1"),
      HOUSE_PAGES.candidates,
    ]) {
      expect(allowed(page)).toBe(true);
    }
  });

  it("never asks for a form", () => {
    expect(allowed("/approvals/decide")).toBe(false);
    expect(allowed("/safe-mode/exit")).toBe(false);
  });
});

describe("the stream topic for each route", () => {
  it.each([
    [ROUTES.turns, "turns"],
    [`${ROUTES.turns}?before=1700000000000`, "turns"],
    [turnRoute("t1"), "turns"],
    [ROUTES.budget, "turns"],
    [ROUTES.approvals, "approvals"],
    ["/api/v1/approvals/apr_1", "approvals"],
    [ROUTES.health, "health"],
    [ROUTES.catalog, "plugins_changed"],
    [ROUTES.plugins, "plugins_changed"],
    ["/ui/v1/tile?plugin=shopping", "ui"],
    [ROUTES.whoami, "whoami"],
  ])("%s refreshes on %s", (route, topic) => {
    expect(topicOf(route)).toBe(topic);
  });

  it("asks for no `.json` twin any more", () => {
    for (const route of [...Object.values(ROUTES), turnRoute("t1")]) expect(route).not.toMatch(/\.json/);
  });
});
