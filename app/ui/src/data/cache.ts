// A small cache over the adapter: one entry per route, shared by every component that reads it,
// fetched again when `core_changed` names its topic. Pages switch instantly to what was last read,
// and say "stale since" when that is all there is.

import { CoreError, type CoreResult, coreGet, onCoreChanged, touches } from "./adapter";
import { topicOf } from "./routes";

export interface Entry<T = unknown> {
  result?: CoreResult<T>;
  error?: CoreError;
  loading: boolean;
}

type Fetch = <T>(route: string) => Promise<CoreResult<T>>;

const EMPTY: Entry = { loading: false };

export class CoreCache {
  private entries = new Map<string, Entry>();
  private inflight = new Map<string, Promise<void>>();
  private listeners = new Map<string, Set<() => void>>();
  private readonly fetcher: Fetch;

  constructor(fetcher: Fetch = coreGet) {
    this.fetcher = fetcher;
  }

  get<T>(route: string): Entry<T> {
    return (this.entries.get(route) ?? EMPTY) as Entry<T>;
  }

  private set(route: string, entry: Entry): void {
    this.entries.set(route, entry);
    for (const l of this.listeners.get(route) ?? []) l();
  }

  /** Fetch `route` now (one request at a time per route). Keeps the last good answer on failure. */
  load(route: string): Promise<void> {
    const running = this.inflight.get(route);
    if (running) return running;
    const before = this.get(route);
    this.set(route, { ...before, loading: true });
    const p = this.fetcher(route)
      .then(
        (result) => this.set(route, { result, loading: false }),
        (err: unknown) =>
          this.set(route, {
            ...(before.result ? { result: before.result } : {}),
            error: err instanceof CoreError ? err : new CoreError("unknown", String(err)),
            loading: false,
          }),
      )
      .finally(() => this.inflight.delete(route));
    this.inflight.set(route, p);
    return p;
  }

  /** Watch `route`; loads it the first time anyone watches. */
  subscribe(route: string, listener: () => void): () => void {
    let set = this.listeners.get(route);
    if (!set) {
      set = new Set();
      this.listeners.set(route, set);
    }
    set.add(listener);
    if (!this.entries.has(route)) void this.load(route);
    return () => {
      set.delete(listener);
    };
  }

  /** Fetch again every watched route whose topic changed. Returns the routes reloaded. */
  invalidate(topics: readonly string[]): string[] {
    const reloaded: string[] = [];
    for (const [route, set] of this.listeners) {
      if (set.size > 0 && touches(topics, topicOf(route))) {
        reloaded.push(route);
        void this.load(route);
      } else if (touches(topics, topicOf(route))) {
        // Nobody watches it now: forget it, so the next watcher fetches fresh.
        this.entries.delete(route);
      }
    }
    return reloaded;
  }

  /** Follow the shell's `core_changed` event. */
  follow(): () => void {
    return onCoreChanged((topics) => this.invalidate(topics));
  }
}

export const coreCache = new CoreCache();
