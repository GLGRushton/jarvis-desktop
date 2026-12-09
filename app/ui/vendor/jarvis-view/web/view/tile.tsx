// `jarvis.tile/1`: a Home tile or a glance row. One quick action at most; the rest of the tile
// opens its screen. Accents are a closed palette mapped to tokens, never a plugin's colour.

import type { Tile } from "../../contracts/tile.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { ActButton, PluginIcon } from "./controls.tsx";
import { clock, current, hasMoving } from "./moving.ts";
import { drawable } from "./prune.ts";
import { Surface } from "./surface.tsx";
import { UpdateLine } from "./text.tsx";
import { Ring } from "./timer.tsx";
import type { RenderOptions, Theme, ViewHost } from "./types.ts";

function Live(props: { tile: Tile }) {
  const t = props.tile;
  const now = useRender().now;
  if (t.timer !== undefined) {
    const left = current(t.timer, now);
    return <span class="jv-num jv-tile-value">{left <= 0 ? "Done" : clock(left)}</span>;
  }
  if (t.progress !== undefined) {
    const value = current(t.progress.value, now, t.progress.max);
    return (
      <Ring fraction={value / t.progress.max}>
        <span class="jv-num">{Math.round((100 * value) / t.progress.max)}%</span>
      </Ring>
    );
  }
  if (t.value !== undefined) return <span class="jv-num jv-tile-value">{t.value}</span>;
  return null;
}

function TileBody(props: { tile: Tile }) {
  const t = props.tile;
  return (
    <>
      <span class={`jv-badge-ic jv-accent-${t.accent ?? "neutral"}`}>
        {t.icon === undefined ? <Icon name="home" /> : <PluginIcon name={t.icon} />}
      </span>
      <span class="jv-item-text">
        <b class="jv-tile-name">{t.title}</b>
        {t.line === undefined ? null : <small class="jv-sub">{t.line}</small>}
      </span>
      {t.badge === undefined ? null : (
        <span class="jv-count" role="img" aria-label={`${t.badge} waiting`}>
          {t.badge}
        </span>
      )}
      <Live tile={t} />
    </>
  );
}

export type TileCardProps = {
  tile: Tile | null;
  /** A tile's `open`: its plugin's screen. */
  onOpen?: ((screen: string) => void) | undefined;
};

/** One tile, or a quiet line in its place when it failed validation. */
export function TileCard(props: TileCardProps) {
  const t = props.tile;
  if (t === null) return <li class="jv-tile jv-tile-error">This could not be shown.</li>;
  if (!drawable(t.schema)) {
    return (
      <li class="jv-tile">
        {t.fallback === undefined ? null : <p>{t.fallback}</p>}
        <UpdateLine />
      </li>
    );
  }
  const { open, onOpen } = { open: t.open, onOpen: props.onOpen };
  return (
    <li class="jv-tile">
      {open === undefined || onOpen === undefined ? (
        <div class="jv-tile-main">
          <TileBody tile={t} />
        </div>
      ) : (
        <button type="button" class="jv-hit jv-tile-main" onClick={() => onOpen(open)}>
          <TileBody tile={t} />
        </button>
      )}
      {t.action === undefined ? null : <ActButton button={t.action} small />}
    </li>
  );
}

/** At most six tiles in one layout (the calm rules), whatever the caller passes. */
export const MAX_TILES = 6;

export type TileGridProps = RenderOptions & {
  tiles: readonly (Tile | null)[];
  host: ViewHost;
  theme?: Theme | undefined;
  label?: string;
};

export function TileGrid(props: TileGridProps) {
  const tiles = props.tiles.slice(0, MAX_TILES);
  return (
    <Surface
      host={props.host}
      mode={props.mode}
      size={props.size}
      sheet={props.sheet}
      stale={props.stale}
      theme={props.theme}
      moving={hasMoving(tiles)}
      class={`jv-root jv-size-${props.size} jv-mode-${props.mode}`}
    >
      <ul class="jv-tiles" aria-label={props.label ?? "Tiles"}>
        {tiles.map((t, i) => (
          <TileCard tile={t} onOpen={props.host.navigate} key={i} />
        ))}
      </ul>
    </Surface>
  );
}
