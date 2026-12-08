// Every core route the window reads, in one place. The core serves read-only JSON under
// `/api/v1/` (camelCase bodies, no `.json` suffix) and the plugin UI under `/ui/v1/`, through Home
// Assistant ingress. The shell's `core_get(route)` adds the ingress prefix and the session cookie.
//
// If the core renames a route, change it here and nowhere else. Every route must pass the shell's
// allow-list (`AllowList::default` in crates/core/src/route.rs, decision D21); routes.test.ts
// checks them against it. Plugins, proposals and memory are not served yet: they answer 404 and
// the window shows "Not available yet" until they are (decision D27).

const API = "/api/v1";

export const ROUTES = {
  /** Who the signed-in person is: `{isOwner, name, uiMode}`. Decides full or simple mode. */
  whoami: `${API}/whoami`,
  /** Turn list, newest first; `?before=<ms>` pages. */
  turns: `${API}/turns`,
  /** Approvals: pending first, then recently decided. A member sees only her own. */
  approvals: `${API}/approvals`,
  /** Versions, budget rung, safe mode, audits, disk, signals. */
  health: `${API}/health`,
  /** The quick-lane budget with daily, per-model and per-work splits. */
  budget: `${API}/budget`,
  /** Last eval runs and the latest run in detail. */
  evals: `${API}/evals`,
  /** The golden-candidate queue. */
  candidates: `${API}/candidates`,
  /** The gap ledger: things Jarvis could not do. */
  gaps: `${API}/gaps`,
  /** Installed skills and plugins. Not served yet (404). */
  plugins: `${API}/plugins`,
  /** Self-upgrade proposals and the changelog. Not served yet (404). */
  proposals: `${API}/proposals`,
  /** What Jarvis remembers. Not served yet (404). */
  memory: `${API}/memory`,
  /** The plugin UI catalogue (plugin-ui contract, section 6). */
  catalog: "/ui/v1/catalog",
} as const;

/** One turn with its spans. */
export function turnRoute(traceId: string): string {
  return `${API}/turn/${encodeURIComponent(traceId)}`;
}

/** The house's own pages, opened in the app with `open_house_page`. Decisions only happen there. */
export const HOUSE_PAGES = {
  approval: (id: string) => `/approvals/${encodeURIComponent(id)}`,
  approvals: "/approvals",
  /** Safe-mode exit lives on the health page (owner only). */
  health: "/health",
  turn: (traceId: string) => `/turn/${encodeURIComponent(traceId)}`,
  candidates: "/candidates",
} as const;

/**
 * The `core_changed` topic that invalidates each route. The core's stream sends `approvals`,
 * `turns`, `health`, `ui`, `plugins_changed` and `desk`; a topic of `*` invalidates everything
 * (sent after every reconnect and when the ingress session is renewed after a sign-in).
 */
export function topicOf(route: string): string {
  const path = route.split("?")[0] ?? "";
  if (path === ROUTES.catalog || path === ROUTES.plugins) return "plugins_changed";
  if (path.startsWith("/ui/")) return "ui";
  const bare = path.replace(/^\/api\/v1\//, "");
  if (bare.startsWith("turn")) return "turns";
  if (bare.startsWith("approvals")) return "approvals";
  // Budget changes with every turn; the rest have no topic of their own and refresh on `*`.
  if (bare === "budget") return "turns";
  return bare.split("/")[0] ?? bare;
}
