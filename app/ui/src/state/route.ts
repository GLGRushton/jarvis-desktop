// Hash routes. The main window's pages are `#/home`, `#/approvals/<id>` and so on; the small
// windows load the same bundle at `#/pill`, `#/summon` and `#/flyout`.

import { useEffect, useState } from "react";

// The owner's pages follow the calm boards (decision D61): Home, Conversations, Needs you
// (`approvals`), Activity, Jarvis (upgrades, skills, memory as tabs), Your things, Settings, and House &
// budget (`house`), reached from Home. The first-pass paths still work: toasts open `/upgrades/<id>`,
// and `/system`, `/plugins`, `/memory` land on their new homes.
export type PageId =
  | "home"
  | "approvals"
  | "conversations"
  | "activity"
  | "jarvis"
  | "house"
  | "things"
  | "thispc"
  | "settings";

/** The Jarvis page's tabs. */
export type JarvisTab = "upgrades" | "skills" | "memory";
export const JARVIS_TABS: readonly JarvisTab[] = ["upgrades", "skills", "memory"];

export type Surface = "main" | "pill" | "summon" | "flyout";

export interface Route {
  surface: Surface;
  page: PageId;
  /** The rest of the path: an approval id, a trace id, a settings section. */
  param: string | null;
  /** The Jarvis page's tab; null elsewhere. */
  tab: JarvisTab | null;
}

export const PAGES: readonly PageId[] = [
  "home",
  "approvals",
  "conversations",
  "activity",
  "jarvis",
  "house",
  "things",
  "thispc",
  "settings",
];

/** Old paths and where they live now. */
const ALIASES: Record<string, { page: PageId; tab?: JarvisTab }> = {
  needs: { page: "approvals" },
  system: { page: "house" },
  upgrades: { page: "jarvis", tab: "upgrades" },
  plugins: { page: "jarvis", tab: "skills" },
  skills: { page: "jarvis", tab: "skills" },
  memory: { page: "jarvis", tab: "memory" },
};

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "").split("?")[0] ?? "";
  const parts = path.split("/").filter(Boolean);
  const head = parts[0] ?? "home";
  if (head === "pill" || head === "summon" || head === "flyout")
    return { surface: head, page: "home", param: null, tab: null };
  const alias = ALIASES[head];
  let rest = parts.slice(1);
  let page: PageId = alias?.page ?? ((PAGES as readonly string[]).includes(head) ? (head as PageId) : "home");
  let tab: JarvisTab | null = alias?.tab ?? null;
  if (page === "jarvis" && !alias) {
    const first = rest[0] as JarvisTab | undefined;
    tab = first && JARVIS_TABS.includes(first) ? first : "upgrades";
    if (first && JARVIS_TABS.includes(first)) rest = rest.slice(1);
  }
  if (!alias && !(PAGES as readonly string[]).includes(head)) page = "home";
  const param = rest.length > 0 ? decodeURIComponent(rest.join("/")) : null;
  return { surface: "main", page, param, tab };
}

export function href(page: PageId, param?: string | null): string {
  return param ? `#/${page}/${encodeURIComponent(param)}` : `#/${page}`;
}

/** A Jarvis tab, with an upgrade or skill selected. */
export function jarvisHref(tab: JarvisTab, param?: string | null): string {
  return param ? `#/jarvis/${tab}/${encodeURIComponent(param)}` : `#/jarvis/${tab}`;
}

/** Go to a page in this window, keeping any fixture query on the hash. */
export function navigate(path: string): void {
  const clean = path.startsWith("#") ? path : `#${path.startsWith("/") ? path : `/${path}`}`;
  const query = window.location.hash.split("?")[1];
  window.location.hash = query && !clean.includes("?") ? `${clean}?${query}` : clean;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
