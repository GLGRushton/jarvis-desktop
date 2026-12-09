// The media card (A9, A10). The controls follow the kind: music skips, books and podcasts jump 30
// seconds, radio is live and cannot seek. A control the plugin leaves out is not drawn.

import type { Action, CallAction } from "../../contracts/controls.ts";
import type { MediaNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { Tap } from "./controls.tsx";
import {
  Art,
  leftWords,
  Position,
  positionOf,
  STATE_WORD,
  Volume,
  VolumeSteps,
} from "./media-parts.tsx";
import { Eq, RoomChip, Rooms } from "./media-rooms.tsx";

/** A9: someone else's playback is replaced only after the core's own question. */
function guarded(action: CallAction, n: MediaNode): CallAction {
  if (n.owner === undefined || action.confirm !== undefined) return action;
  const text = `${n.owner.name} is playing here. Replace?`;
  return { ...action, confirm: { text, yes: "Replace", no: "Cancel" } };
}

type JumpIcon = "replay" | "forward" | "skip" | "stop";

function Jump(props: {
  action: CallAction | undefined;
  label: string;
  icon: JumpIcon;
  cls?: string;
}) {
  if (props.action === undefined) return null;
  const thirty = props.icon === "replay" || props.icon === "forward";
  return (
    <Tap
      action={props.action}
      label={props.action.label ?? props.label}
      class={`jv-skip ${props.cls ?? ""}`}
    >
      <Icon name={props.icon} />
      {thirty ? <em aria-hidden="true">30</em> : null}
    </Tap>
  );
}

/** While playing, `jv-playing` strokes the pause glyph's two bars; play stays a filled triangle. */
function PlayPause(props: { node: MediaNode; action: CallAction }) {
  const playing = props.node.state === "playing";
  return (
    <Tap
      action={guarded(props.action, props.node)}
      label={props.action.label ?? (playing ? "Pause" : "Play")}
      class={playing ? "jv-play jv-playing" : "jv-play"}
    >
      <Icon name={playing ? "pause" : "play"} />
    </Tap>
  );
}

function Transport(props: { node: MediaNode }) {
  const n = props.node;
  const c = n.controls ?? {};
  const music = n.kind === "music";
  const spoken = n.kind === "book" || n.kind === "podcast";
  const pp = c.play_pause;
  return (
    <div class="jv-transport">
      {music ? <Jump action={c.previous} label="Previous" icon="skip" cls="jv-flip" /> : null}
      {spoken ? <Jump action={c.back_30} label="Back 30 seconds" icon="replay" /> : null}
      {pp === undefined ? null : <PlayPause node={n} action={pp} />}
      {n.kind === "radio" && c.stop !== undefined ? (
        <Jump action={c.stop} label="Stop" icon="stop" />
      ) : null}
      {spoken ? <Jump action={c.forward_30} label="Forward 30 seconds" icon="forward" /> : null}
      {music ? <Jump action={c.next} label="Next" icon="skip" /> : null}
    </div>
  );
}

function Extras(props: { node: MediaNode }) {
  const c = props.node.controls ?? {};
  const extras: [Action | undefined, string][] = [
    [c.speed, "Speed"],
    [c.sleep, "Sleep timer"],
    [c.chapters, "Chapters"],
  ];
  const shown = extras.filter((e): e is [Action, string] => e[0] !== undefined);
  if (shown.length === 0) return null;
  return (
    <div class="jv-chips jv-media-extras">
      {shown.map(([a, word], i) => (
        <Tap action={a} class="jv-chip" key={i}>
          {a.label ?? word}
        </Tap>
      ))}
    </div>
  );
}

/** Browse leaves the player, so it is the kit's quiet text link under the transport, not a chip. */
function Browse(props: { node: MediaNode }) {
  const a = props.node.browse;
  if (a === undefined) return null;
  return (
    <Tap action={a} class="jv-btn jv-btn-quiet jv-media-browse">
      {a.label ?? "Browse"}
    </Tap>
  );
}

/** Simple mode: one card that says where and what, big transport, volume as two steps. */
function SimpleCard(props: { node: MediaNode }) {
  const n = props.node;
  const r = useRender();
  const at = positionOf(n, r.now);
  return (
    <section
      class={`jv-media jv-media-card jv-media-${n.kind}`}
      aria-label={`${n.room.name}, ${STATE_WORD[n.state]}`}
    >
      <p class="jv-media-where">
        {n.state === "playing" ? <Eq /> : null}
        {STATE_WORD[n.state]} in the {n.room.name}
      </p>
      <div class="jv-media-row">
        <Art node={n} />
        <div class="jv-media-text">
          {n.title === undefined ? null : <h2 class="jv-media-title">{n.title}</h2>}
          {n.subtitle === undefined ? null : <p class="jv-sub">{n.subtitle}</p>}
          {at === null || n.duration === undefined || n.kind === "radio" ? null : (
            <p class="jv-sub jv-media-left">{leftWords(n.duration - at)}</p>
          )}
        </div>
      </div>
      <Position node={n} times={false} />
      <Transport node={n} />
      <VolumeSteps node={n} />
    </section>
  );
}

/**
 * The rooms as a column beside the player (the DesktopMedia board). Drawn always and shown only
 * where the page is wide enough; elsewhere the room chip's sheet offers the same rooms.
 */
function Side(props: { node: MediaNode }) {
  const rooms = props.node.rooms ?? [];
  if (rooms.length === 0) return null;
  return (
    <nav class="jv-media-side" aria-label="Rooms">
      <Rooms rooms={rooms} here={props.node.room.id} />
    </nav>
  );
}

export function MediaView(props: { node: MediaNode }) {
  const n = props.node;
  if (useRender().mode === "simple") return <SimpleCard node={n} />;
  return (
    <section
      class={`jv-media jv-media-${n.kind}`}
      aria-label={`${n.room.name}, ${STATE_WORD[n.state]}`}
    >
      <Side node={n} />
      <RoomChip node={n} />
      <Art node={n} />
      <div class="jv-media-text">
        {n.title === undefined ? null : <h2 class="jv-media-title">{n.title}</h2>}
        {n.subtitle === undefined ? null : <p class="jv-sub">{n.subtitle}</p>}
      </div>
      <Position node={n} times />
      <Transport node={n} />
      <Volume node={n} />
      <Extras node={n} />
      <Browse node={n} />
    </section>
  );
}
