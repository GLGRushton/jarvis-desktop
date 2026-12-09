// The fixture house must speak exactly as the core does. Each fixture answer is compared, key by
// key and kind by kind, with an answer the core's own builders produced (wire-samples/core.json).
// A key the core never sends fails here; so does a key the core always sends that the fixtures
// leave out. This is what keeps hand-made fixtures from hiding a mismatch with the real house.

import { describe, expect, it } from "vitest";
import { FIXTURE_ROUTES, fixtureCoreGet } from "./fixtures";
import samples from "./wire-samples/core.json";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const S = samples as unknown as Record<string, Json>;

/** The sample(s) for a route: every builder answer we have for it, owner's and member's. */
function samplesFor(route: string): Json[] {
  const name = route
    .replace(/^\/api\/v1\//, "")
    .replace(/^turn\/.*/, "turn_*")
    .replace(/^approvals\/.*/, "approvals_*");
  return Object.entries(S)
    .filter(([k]) => {
      const bare = k.replace(/^member_/, "").replace(/_running$/, "");
      return name.endsWith("*") ? bare.startsWith(name.slice(0, -1)) : bare === name;
    })
    .map(([, v]) => v);
}

const kind = (v: Json): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** Every object found at the same place in any of the samples, arrays flattened. */
function merge(values: Json[]): { keys: Map<string, Json[]>; kinds: Set<string> } {
  const keys = new Map<string, Json[]>();
  const kinds = new Set<string>();
  for (const v of values) {
    kinds.add(kind(v));
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v)) keys.set(k, [...(keys.get(k) ?? []), x]);
    }
  }
  return { keys, kinds };
}

/** Differences between a fixture value and the samples at `path`. */
function compare(fixture: Json, samples: Json[], path: string, out: string[]): void {
  const present = samples.filter((s) => s !== undefined);
  if (present.length === 0) return;
  const { keys, kinds } = merge(present);
  const k = kind(fixture);
  // null is always allowed where the core sends null somewhere, and a sample's null says nothing
  // about what the non-null value looks like.
  if (k === "null" || (kinds.size === 1 && kinds.has("null"))) return;
  if (!kinds.has(k)) {
    out.push(`${path}: fixture is ${k}, the core sends ${[...kinds].join(" or ")}`);
    return;
  }
  if (k === "array") {
    const items = present.filter(Array.isArray).flat() as Json[];
    for (const [i, item] of (fixture as Json[]).entries()) compare(item, items, `${path}[${i}]`, out);
    return;
  }
  if (k !== "object") return;
  const f = fixture as Record<string, Json>;
  const objects = present.filter((s) => kind(s) === "object") as Record<string, Json>[];
  for (const key of Object.keys(f)) {
    if (!keys.has(key)) out.push(`${path}.${key}: the core never sends this`);
    else compare(f[key] as Json, keys.get(key) as Json[], `${path}.${key}`, out);
  }
  // A key every sample object carries is one the core always sends.
  for (const key of keys.keys()) {
    if (objects.every((o) => key in o) && !(key in f) && !OPTIONAL.has(key)) {
      out.push(`${path}.${key}: the core always sends this; the fixture leaves it out`);
    }
  }
}

/** Keys the core sends only to some people (the owner's locks and people, a running trial's id). */
const OPTIONAL = new Set(["locks", "people", "guest", "memory"]);

describe("the fixture house speaks as the core does", () => {
  it("has a sample from the core's builders for every route it serves", () => {
    for (const r of FIXTURE_ROUTES) expect(samplesFor(r).length, r).toBeGreaterThan(0);
  });

  for (const who of ["owner", "member"] as const) {
    it.each(FIXTURE_ROUTES)(`${who}: %s matches the core's shape`, async (route) => {
      const params = new URLSearchParams(who === "member" ? "who=member" : "");
      let data: Json;
      try {
        data = (await fixtureCoreGet(route, params)).data as Json;
      } catch (err) {
        // A member is refused administrators' pages, as ingress refuses them, and sees no
        // approval that is not hers.
        expect(who).toBe("member");
        expect(["not_allowed", "not_found"]).toContain(err);
        return;
      }
      const diffs: string[] = [];
      compare(data, samplesFor(route), route, diffs);
      expect(diffs).toEqual([]);
    });
  }
});
