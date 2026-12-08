// Every core route the window reads, in one place. The core serves read-only JSON twins of its
// viewer pages through Home Assistant ingress (desktop architecture recommendation, "Changes to the
// core"); each twin is the HTML page's path with `.json` on the end, so `/approvals` (HTML) has
// `/approvals.json`. The shell's `core_get(route)` adds the ingress prefix and the session cookie.
//
// The JSON twins are being built alongside this window. If the core picks other names, change
// them here and nowhere else. Every route must pass the shell's allow-list (`AllowList::default`
// in crates/core/src/route.rs, decision D21); routes.test.ts checks them against it. The turn list
// and "who am I" have no viewer page to twin, so they live under the core's read-only `/api/v1/`.

export const ROUTES = {
  /** Who the signed-in person is: owner or not, approver or not. Decides full or simple mode. */
  whoami: "/api/v1/whoami",
  /** Turn list, newest first; `?before=<ms>` pages, like `/` does. */
  turns: "/api/v1/turns",
  /** Approvals: pending first, then recently decided. A member sees only her own. */
  approvals: "/approvals.json",
  /** Versions, budget rung, safe mode, audits, disk, signals (`/health`). */
  health: "/health.json",
  /** The quick-lane budget with daily, per-model and per-work splits. */
  budget: "/budget.json",
  /** Last eval runs, the latest run in detail, and the golden-candidate queue (`/evals`). */
  evals: "/evals.json",
  /** The gap ledger: things Jarvis could not do (`/gaps`). */
  gaps: "/gaps.json",
  /** Installed skills and plugins with grants, tools, permissions and host events. */
  plugins: "/plugins.json",
  /** Self-upgrade proposals and the changelog (Phase 3 to 4). */
  proposals: "/proposals.json",
  /** What Jarvis remembers (core Phase 2). Not built yet: answers `not_found` until it is. */
  memory: "/memory.json",
  /** The plugin UI catalogue (plugin-ui contract, section 6). */
  catalog: "/ui/v1/catalog",
} as const;

/** One turn with its spans (`/turn/<id>`). */
export function turnRoute(traceId: string): string {
  return `/turn/${encodeURIComponent(traceId)}.json`;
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
 * The `core_changed` topic that invalidates each route. A topic of `*` invalidates everything
 * (sent when the ingress session is renewed after a sign-in).
 */
export function topicOf(route: string): string {
  const path = route.replace(/^\/api\/v1/, "").split("?")[0] ?? "";
  if (path.startsWith("/turn")) return "turns";
  if (route.startsWith("/ui/")) return "plugins";
  return path.replace(/^\//, "").replace(/\.json$/, "");
}
