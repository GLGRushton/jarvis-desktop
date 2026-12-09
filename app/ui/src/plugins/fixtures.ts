// The fixture shell's plugin routes (card D-8): `/ui/v1/catalog`, each tile, glance and screen, a
// tap and a picture. The answers in fixtures/plugins.json were served by the core's own UI service
// and signed by its own signing (scripts/plugin-fixtures.mjs), with fictional content, a fictional
// commit and the test reference `v1.test-payload.test-signature`, so they have exactly the shape
// the core sends. Query parameters pick a set:
//   (none)         what the owner's box answered on 9 December 2026, with fictional items: no
//                  speakers, nothing running, four things to buy
//   ?plugins=busy  the core's own validated fixtures: a book paused, a timer running, a long list
//   ?plugins=none  a catalogue with no plugins
//   ?plugins=broken  every tile and screen answers the core's error envelope

import { FIXTURE_ART } from "./fixtures/art";
import raw from "./fixtures/plugins.json";

type Answer = { status: number; body: unknown };
type FixtureSet = Record<string, Answer>;

const SETS = { idle: raw.idle as FixtureSet, busy: raw.busy as FixtureSet };
export const FIXTURE_COMMIT: string = raw._meta.commit;
export const TEST_REF: string = raw._meta.ref;

export interface PluginAnswer {
  data: unknown;
  fetched_at_ms: number;
  stale: boolean;
  stale_reason: string | null;
}

const KIND = /^\/ui\/v1\/(tile|glance|view)\/([a-z][a-z0-9-]*)\/([0-9a-f]{40})(?:\/([A-Za-z0-9_.-]+))?$/;

/** When the fixture shell started: moving values (`{value, at, rate}`) start from here. */
const STARTED = new Date(Date.now() - 1000).toISOString();

/** The core's moving values carry the time they were read; the fixtures' are re-dated to now. */
function fresh(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(fresh);
  if (v === null || typeof v !== "object") return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fresh(x)]));
  return "value" in o && "rate" in o && typeof o.at === "string" ? { ...o, at: STARTED } : o;
}

function setOf(params: URLSearchParams): FixtureSet {
  return params.get("plugins") === "busy" ? SETS.busy : SETS.idle;
}

/** The core's answer when a plugin did not draw a surface (src/ui/serve/service.ts). */
function failed(plugin: string, commit: string, surface: string, set: FixtureSet): unknown {
  const screen = set[`${plugin}.list`] ?? set[`${plugin}.player`];
  const fallback = (screen?.body as { fallback?: unknown } | undefined)?.fallback;
  return { plugin, commit, surface, error: "error", ...(fallback === undefined ? {} : { fallback }) };
}

/** The answer to `route`, or undefined when it is not a plugin route (the other fixtures answer). */
export function pluginFixtureGet(route: string, params: URLSearchParams): PluginAnswer | undefined {
  const [path = ""] = route.split("?");
  if (!path.startsWith("/ui/v1/")) return undefined;
  const fail = params.get("core");
  if (fail) throw fail;
  const stale = params.get("stale") === "1";
  const ok = (data: unknown): PluginAnswer => ({
    data,
    fetched_at_ms: stale ? Date.now() - 6 * 60_000 : Date.now(),
    stale,
    stale_reason: stale ? "unreachable" : null,
  });
  const which = params.get("plugins");
  const set = setOf(params);
  const catalog = set.catalog?.body as { plugins: unknown[] };
  if (path === "/ui/v1/catalog") return ok(which === "none" ? { ...catalog, plugins: [] } : catalog);
  const m = KIND.exec(path);
  if (!m) throw "not_found";
  const [, kind = "", plugin = "", commit = "", screen] = m;
  if (commit !== FIXTURE_COMMIT || !set[`${plugin}.tile`]) throw "not_found";
  const key = kind === "view" ? `${plugin}.${screen ?? ""}` : `${plugin}.${kind}`;
  const surface = kind === "view" ? `screen.${screen ?? ""}` : kind;
  const got = set[key];
  if (which === "broken" || got === undefined) return ok(failed(plugin, commit, surface, set));
  return ok(fresh(got.body));
}

/** A tap: done, as the core answers one it ran. A reference it never signed is refused. */
export function pluginFixtureAct(tap: unknown): unknown {
  const ref = (tap as { ref?: unknown } | null)?.ref;
  if (ref !== TEST_REF) throw "not_allowed";
  return { result: "done" };
}

/** A picture from the image proxy: the fixture cover for any asset of a plugin that is served. */
export function pluginFixtureImage(route: string): string {
  if (!/^\/ui\/v1\/image\/[a-z][a-z0-9-]*\/[0-9a-f]{40}\/(asset|entity)\/[A-Za-z0-9_.%-]+$/.test(route))
    throw "route_refused";
  return FIXTURE_ART;
}
