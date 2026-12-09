// The owner's things as the calm boards draw them: Home's row of four cards (Music with its art and
// play or pause, Shopping, Timers with the big countdown, ...) and the Your things grid of up to
// six. Each card shows only what the plugin's tile says (face.ts); its one action is the plugin's
// own, run through the core's renderer (Surface: the confirm, the toast and its undo), so a tap
// here takes the same road as on the phone.

import type { Tile } from "../../../vendor/jarvis-view/contracts/tile.ts";
import { Icon } from "../../../vendor/jarvis-view/web/icons/index.ts";
import { useRender } from "../../../vendor/jarvis-view/web/view/context.ts";
import { ActButton, IconTap, PluginIcon } from "../../../vendor/jarvis-view/web/view/controls.tsx";
import { hasMoving } from "../../../vendor/jarvis-view/web/view/moving.ts";
import { Surface } from "../../../vendor/jarvis-view/web/view/surface.tsx";
import type { ViewHost } from "../../../vendor/jarvis-view/web/view/types.ts";
import { primaryScreen } from "../catalog";
import { type Face, faceOf } from "../face";
import type { TileSlot, TilesProps } from "../island-api";
import { HOME_THINGS, MAX_THINGS } from "../things";

/** The screen a tap on the card opens: the tile's own `open`, else the plugin's primary screen. */
export function opensTo(slot: TileSlot): string | null {
  const own = slot.tile?.open;
  if (own !== undefined && slot.plugin.screens.some((s) => s.id === own)) return own;
  return primaryScreen(slot.plugin)?.id ?? null;
}

function Badge(props: { tile: Tile | null }) {
  const n = props.tile?.badge;
  if (n === undefined) return null;
  return (
    <span class="pt-badge" role="img" aria-label={`${n} waiting`}>
      {n}
    </span>
  );
}

function Cap(props: { slot: TileSlot; variant: TilesProps["variant"] }) {
  const { slot } = props;
  const icon = slot.tile?.icon ?? slot.plugin.icon ?? undefined;
  return (
    <span class="pt-cap">
      <span class="pt-icon" aria-hidden="true">
        <PluginIcon name={icon} />
      </span>
      <span class="pt-name">{slot.plugin.title}</span>
      <Badge tile={slot.tile} />
      {props.variant === "things" ? <Icon name="chevron" /> : null}
    </span>
  );
}

function Body(props: { face: Face; variant: TilesProps["variant"] }) {
  const f = props.face;
  switch (f.kind) {
    case "media":
      return (
        <span class="pt-body pt-media">
          {props.variant === "home" ? <span class="pt-art" aria-hidden="true" /> : null}
          <span class="pt-words">
            <b class="pt-headline">{f.headline}</b>
            {f.sub === null ? null : <small class="pt-sub">{f.sub}</small>}
          </span>
        </span>
      );
    case "timer":
      return (
        <span class="pt-body pt-timer">
          <span class="pt-timer-row">
            {f.label === null ? null : <b class="pt-label">{f.label}</b>}
            <span class="pt-clock">{f.clock}</span>
          </span>
          {f.sub === null ? null : <small class="pt-sub">{f.sub}</small>}
        </span>
      );
    case "progress":
      return (
        <span class="pt-body pt-progress">
          <span class="pt-timer-row">
            {f.label === null ? null : <b class="pt-label">{f.label}</b>}
            <span class="pt-clock">{f.percent}%</span>
          </span>
          <span class="pt-bar" aria-hidden="true">
            <span class={`pt-fill pt-w${Math.round(f.percent / 5) * 5}`} />
          </span>
          {f.sub === null ? null : <small class="pt-sub">{f.sub}</small>}
        </span>
      );
    case "text":
      return (
        <span class="pt-body">
          <b class="pt-headline">{f.headline}</b>
          {f.sub === null ? null : <small class="pt-sub">{f.sub}</small>}
        </span>
      );
    default:
      return (
        <span class="pt-body">
          <small class="pt-sub">{f.sub}</small>
        </span>
      );
  }
}

/** The card's one action: the plugin's own, or the way into its screen. */
function Foot(props: { slot: TileSlot; face: Face; screen: string | null; open: () => void }) {
  const a = props.slot.tile?.action;
  if (a !== undefined) {
    if (props.face.kind === "media") {
      const icon = props.face.playing ? "pause" : "play";
      return (
        <span class="pt-foot">
          <IconTap icon={icon} label={a.label} action={a.action} class="pt-play" />
        </span>
      );
    }
    return (
      <span class="pt-foot">
        <ActButton button={a} small />
      </span>
    );
  }
  if (props.screen === null) return null;
  return (
    <span class="pt-foot">
      <button type="button" class="pt-open jv-hit" onClick={props.open}>
        Open
        <Icon name="chevron" />
      </button>
    </span>
  );
}

function Card(props: { slot: TileSlot; p: TilesProps }) {
  const { slot, p } = props;
  const now = useRender().now;
  const screen = opensTo(slot);
  const face = faceOf(slot.plugin, slot.tile, slot.failed, now);
  const accent = slot.tile?.accent ?? slot.plugin.accent ?? "neutral";
  const open = () => p.open(slot.plugin.plugin, screen);
  const current = p.current === slot.plugin.plugin;
  const cls = `pt pt-${p.variant} pt-accent-${accent} pt-face-${face.kind}${current ? " pt-current" : ""}${
    slot.loading ? " pt-loading" : ""
  }`;
  const main = (
    <>
      <Cap slot={slot} variant={p.variant} />
      <Body face={face} variant={p.variant} />
    </>
  );
  return (
    <li class={cls} aria-busy={slot.loading || undefined}>
      {screen === null ? (
        <div class="pt-main">{main}</div>
      ) : (
        <button
          type="button"
          class="pt-main jv-hit"
          aria-label={`${slot.plugin.title}: open`}
          aria-current={current || undefined}
          onClick={open}
        >
          {main}
        </button>
      )}
      {p.variant === "home" ? <Foot slot={slot} face={face} screen={screen} open={open} /> : null}
    </li>
  );
}

export function TileRow(props: TilesProps & { host: ViewHost }) {
  const limit = props.variant === "home" ? HOME_THINGS : MAX_THINGS;
  const slots = props.slots.slice(0, limit);
  return (
    <Surface
      host={props.host}
      mode={props.mode}
      size="regular"
      sheet="side"
      stale={props.stale}
      moving={hasMoving(slots.map((s) => s.tile))}
      class={`jv-root plugin-tiles plugin-tiles-${props.variant}`}
    >
      <ul class={`pt-list pt-list-${props.variant}`} aria-label="Your things">
        {slots.map((s) => (
          <Card key={s.plugin.plugin} slot={s} p={props} />
        ))}
      </ul>
    </Surface>
  );
}
