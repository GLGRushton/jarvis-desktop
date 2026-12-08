import { useCallback, useSyncExternalStore } from "react";
import { coreCache, type Entry } from "./cache";

/** Read a core route and stay current with `core_changed`. Pass `null` to read nothing. */
export function useCore<T>(route: string | null): Entry<T> & { reload: () => void } {
  const subscribe = useCallback(
    (onChange: () => void) => (route ? coreCache.subscribe(route, onChange) : () => {}),
    [route],
  );
  const snapshot = useCallback(() => (route ? coreCache.get<T>(route) : EMPTY), [route]) as () => Entry<T>;
  const entry = useSyncExternalStore(subscribe, snapshot, snapshot);
  const reload = useCallback(() => {
    if (route) void coreCache.load(route);
  }, [route]);
  return { ...entry, reload };
}

const EMPTY: Entry = { loading: false };
