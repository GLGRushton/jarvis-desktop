// The owner's things, read from the core and kept current: the catalogue (fetched again on
// `plugins_changed`) and each plugin's tile (fetched again on `ui`), through the shell's
// `core_get` and the window's shared cache, so Home and Your things read each route once.

import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { coreCache, type Entry } from "../data/cache";
import { ROUTES } from "../data/routes";
import { useCore } from "../data/useCore";
import { type CatalogPlugin, catalogOf, hasThing, homeOrder } from "./catalog";
import type { TileSlot } from "./island-api";
import { tileOf } from "./surface";

/** Several routes at once, each as `useCore` reads one. */
export function useCoreRoutes(routes: readonly string[]): Entry[] {
  const key = routes.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `routes`.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const offs = routes.map((r) => coreCache.subscribe(r, onChange));
      return () => {
        for (const off of offs) off();
      };
    },
    [key],
  );
  const last = useRef<Entry[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `routes`.
  const snapshot = useCallback(() => {
    const next = routes.map((r) => coreCache.get(r));
    const prev = last.current;
    if (next.length === prev.length && next.every((e, i) => e === prev[i])) return prev;
    last.current = next;
    return next;
  }, [key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export interface Things {
  /** The catalogue's read, for the page's loading, error and stale notes. */
  catalog: Entry<unknown> & { reload: () => void };
  /** The catalogue's plugins in the core's order; null until it has been read. */
  plugins: CatalogPlugin[] | null;
  /** One slot per plugin with something to show, in the same order. */
  slots: TileSlot[];
  stale: boolean;
  /** Why the catalogue could not be read, when it could not. */
  error: Entry["error"];
  loading: boolean;
  reload: () => void;
}

export function useThings(): Things {
  const catalog = useCore<unknown>(ROUTES.catalog);
  const plugins = useMemo(() => {
    const list = catalog.result ? catalogOf(catalog.result.data) : null;
    return list === null ? null : homeOrder(list.filter(hasThing));
  }, [catalog.result]);
  const routes = useMemo(() => (plugins ?? []).flatMap((p) => (p.tile ? [p.tile.url] : [])), [plugins]);
  const tiles = useCoreRoutes(routes);
  const slots = useMemo(
    () =>
      (plugins ?? []).map((plugin): TileSlot => {
        const at = plugin.tile ? routes.indexOf(plugin.tile.url) : -1;
        const e = at < 0 ? undefined : tiles[at];
        const tile = e?.result ? tileOf(e.result.data) : null;
        return {
          plugin,
          tile,
          failed: at >= 0 && tile === null && (e?.error !== undefined || e?.result !== undefined),
          loading: at >= 0 && tile === null && e?.error === undefined && e?.result === undefined,
        };
      }),
    [plugins, routes, tiles],
  );
  const stale = Boolean(catalog.result?.stale) || tiles.some((t) => t.result?.stale);
  return {
    catalog,
    plugins,
    slots,
    stale,
    error: catalog.error,
    loading: catalog.loading,
    reload: catalog.reload,
  };
}
