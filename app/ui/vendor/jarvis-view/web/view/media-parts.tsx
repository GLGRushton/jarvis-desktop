// The media card's smaller parts: the position and volume tracks, and the art.
// A track is a native range over a progress bar: the bar draws the fill, the range takes the
// finger and the keyboard, and neither needs an inline style (the page CSP has no 'unsafe-inline').

import { useState } from "preact/hooks";
import type { CallAction, MediaState } from "../../contracts/controls.ts";
import type { MediaNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { clock, current } from "./moving.ts";

export const STATE_WORD: Record<MediaState, string> = {
  playing: "Playing",
  paused: "Paused",
  idle: "Idle",
  off: "Off",
};

type TrackProps = {
  value: number;
  max: number;
  label: string;
  action?: CallAction | undefined;
  tone: "brass" | "quiet";
};

/** A filled track, with a thumb only when it can be moved. */
export function Track(props: TrackProps) {
  const r = useRender();
  const a = props.action;
  return (
    <div class={`jv-track jv-track-${props.tone}${a === undefined ? "" : " jv-track-live"}`}>
      <progress
        value={props.value}
        max={props.max}
        aria-hidden={a !== undefined}
        aria-label={props.label}
      />
      {a === undefined ? null : (
        <input
          class="jv-hit"
          type="range"
          min={0}
          max={props.max}
          value={Math.floor(props.value)}
          aria-label={a.label ?? props.label}
          disabled={r.stale}
          onChange={(e) => void r.run(a, Number(e.currentTarget.value))}
        />
      )}
    </div>
  );
}

/** Where playback is: the moving position, or still while paused. */
export function positionOf(n: MediaNode, now: number): number | null {
  if (n.position === undefined || n.duration === undefined) return null;
  return n.state === "playing" ? current(n.position, now, n.duration) : n.position.value;
}

/** "5 h 12 min left", "40 min left": what simple mode says in place of two clocks. */
export function leftWords(seconds: number): string {
  const m = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h ${m % 60} min left` : `${m} min left`;
}

export function Position(props: { node: MediaNode; times: boolean }) {
  const n = props.node;
  const r = useRender();
  if (n.kind === "radio") return <span class="jv-tag jv-live">Live</span>;
  const at = positionOf(n, r.now);
  if (at === null || n.duration === undefined) return null;
  const seek = props.times ? n.controls?.seek : undefined;
  return (
    <div class="jv-position">
      <Track value={at} max={n.duration} label="Position" action={seek} tone="brass" />
      {props.times ? (
        <div class="jv-times">
          <span>{clock(at)}</span>
          <span>−{clock(n.duration - at)}</span>
        </div>
      ) : null}
    </div>
  );
}

export function Volume(props: { node: MediaNode }) {
  const v = props.node.volume;
  if (v === undefined) return null;
  return (
    <div class="jv-volume">
      <Icon name="volume" />
      <Track
        value={v.value}
        max={100}
        label={`Volume, ${props.node.room.name}`}
        action={v.action}
        tone="quiet"
      />
      <span class="jv-num">{v.value}</span>
    </div>
  );
}

const STEP = 5;

/** Simple mode: quieter and louder as two big buttons, the number between them. */
export function VolumeSteps(props: { node: MediaNode }) {
  const v = props.node.volume;
  const r = useRender();
  const [shown, setShown] = useState<number | null>(null);
  if (v === undefined) return null;
  const now = shown ?? v.value;
  const room = props.node.room.name;
  const set = async (to: number) => {
    const next = Math.min(100, Math.max(0, to));
    setShown(next);
    if (!(await r.run(v.action, next))) setShown(null);
  };
  return (
    <div class="jv-volume jv-volume-steps">
      <button
        type="button"
        class="jv-hit jv-skip"
        aria-label={`Quieter, ${room}`}
        disabled={r.stale}
        onClick={() => void set(now - STEP)}
      >
        <Icon name="minus" />
      </button>
      <div class="jv-volume-mid">
        <span class="jv-num">{now}</span>
        <Track value={now} max={100} label={`${room} volume`} tone="quiet" />
      </div>
      <button
        type="button"
        class="jv-hit jv-skip"
        aria-label={`Louder, ${room}`}
        disabled={r.stale}
        onClick={() => void set(now + STEP)}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

/** The art, or a quiet square in its place: a picture is never required. */
export function Art(props: { node: MediaNode }) {
  const r = useRender();
  const n = props.node;
  const src = n.image === undefined ? null : r.image(n.image);
  if (src !== null) return <img class="jv-art" src={src} alt="" />;
  return (
    <span class="jv-art jv-art-none" aria-hidden="true">
      <Icon name={n.kind === "book" ? "book" : "music"} />
    </span>
  );
}
