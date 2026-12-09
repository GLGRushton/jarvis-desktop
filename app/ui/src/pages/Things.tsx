// Your things (calm board "Your things: six plugin tiles"): at most six tiles, each its plugin's own
// tile (card D-8). A tap docks the plugin's primary screen (its first with a desktop panel) on the
// right, drawn by the core's renderer; a second tap on another replaces it. New plugins appear
// when the catalogue changes (`plugins_changed`), without a release of the app.

import { useMemo } from "react";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { useCore } from "../data/useCore";
import { primaryScreen, screenById } from "../plugins/catalog";
import { Island } from "../plugins/Island";
import type { PanelProps, TilesProps } from "../plugins/island-api";
import { thingOf, thingPath } from "../plugins/paths";
import { MAX_THINGS, thingsLine } from "../plugins/things";
import { useThings } from "../plugins/useThings";
import { useAddress } from "../state/hooks";
import { navigate } from "../state/route";

/** Contract 4.6: at most six tiles for everyone. */
export const TILE_LIMIT = MAX_THINGS;

function Docked({ props }: { props: Omit<PanelProps, "reply" | "onRetry"> }) {
  const read = useCore<unknown>(`${props.screen.url}?size=regular`);
  const reply = read.result ? read.result.data : read.error ? null : undefined;
  const panel = useMemo(
    (): PanelProps => ({
      ...props,
      reply,
      stale: props.stale || Boolean(read.result?.stale),
      onRetry: read.reload,
    }),
    [props, reply, read.result?.stale, read.reload],
  );
  return (
    <aside className="plugin-dock wide-panel" aria-label={`${props.plugin.title}, docked`}>
      <Island kind="panel" props={panel} key={props.screen.url} />
    </aside>
  );
}

export function ThingsPage({ plugin }: { plugin: string | null }) {
  const things = useThings();
  const address = useAddress();
  const sir = address ? `, ${address}` : "";
  const want = thingOf(plugin);
  const open = things.plugins?.find((p) => p.plugin === want?.plugin) ?? null;
  const screen = open
    ? ((want?.screen ? screenById(open, want.screen) : undefined) ?? primaryScreen(open) ?? null)
    : null;
  const shown = useMemo(() => things.slots.slice(0, TILE_LIMIT), [things.slots]);
  const off = shown.filter((s) => s.failed).length;
  const tiles = useMemo(
    (): TilesProps => ({
      variant: "things",
      slots: shown,
      stale: things.stale,
      mode: "full",
      current: open && screen ? open.plugin : null,
      open: (p, s) => navigate(thingPath(p, s)),
    }),
    [shown, things.stale, open, screen],
  );
  const dock = useMemo(
    () =>
      open && screen
        ? {
            plugin: open,
            screen,
            stale: things.stale,
            mode: "full" as const,
            onClose: () => navigate("/things"),
          }
        : null,
    [open, screen, things.stale],
  );
  return (
    <div className={`calm-page things${dock ? " things-docked" : ""}`}>
      <div className="things-main">
        <header className="calm-head">
          <h1 className="page-title">Your things</h1>
          <p className="calm-line voice">{thingsLine(shown.length, off, sir)}</p>
        </header>
        <StaleNote entry={things.catalog} />
        <Loaded entry={things.catalog} reload={things.reload} what="your things">
          {() =>
            shown.length === 0 ? (
              <Empty>Nothing here yet. Plugins that draw a page appear by themselves.</Empty>
            ) : (
              <Island kind="tiles" props={tiles} className="things-tiles" />
            )
          }
        </Loaded>
        <p className="small dim foot-note">
          Pages come from each plugin and update with it. New ones appear here by themselves.
        </p>
      </div>
      {dock ? <Docked props={dock} /> : null}
    </div>
  );
}
