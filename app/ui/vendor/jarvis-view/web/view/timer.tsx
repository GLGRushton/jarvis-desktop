// Progress, timers (A11) and the step pager (A8). Moving values come from `{value, at, rate}`;
// the ring is SVG attributes, never an inline style (the page CSP has no 'unsafe-inline').

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { ProgressNode, StepsNode, TimerNode } from "../../contracts/view.ts";
import { useRender } from "./context.ts";
import { ActButton, Tap } from "./controls.tsx";
import { clock, current } from "./moving.ts";

export function ProgressView(props: { node: ProgressNode }) {
  const n = props.node;
  const value = current(n.value, useRender().now, n.max);
  return (
    <div class="jv-progress">
      {n.label === undefined ? null : <span class="jv-progress-label">{n.label}</span>}
      <progress class="jv-bar" value={value} max={n.max} aria-label={n.label ?? "Progress"} />
    </div>
  );
}

// The small ring is the kit's 48 px ring with its 8 px band: drawn in the same 120 box, the band
// is 20 units wide, so its radius is 50.
const RING_R = 54;
const SMALL_R = 50;

export function Ring(props: { fraction: number; small?: boolean; children?: ComponentChildren }) {
  const shown = Math.min(1, Math.max(0, props.fraction));
  const r = props.small ? SMALL_R : RING_R;
  const c = 2 * Math.PI * r;
  return (
    <div class={props.small ? "jv-ring jv-ring-sm" : "jv-ring"}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle class="jv-ring-track" cx="60" cy="60" r={r} />
        <circle
          class="jv-ring-fill"
          cx="60"
          cy="60"
          r={r}
          stroke-dasharray={`${(shown * c).toFixed(1)} ${c.toFixed(1)}`}
          transform="rotate(-90 60 60)"
        />
      </svg>
      {props.children === undefined ? null : <div class="jv-ring-text">{props.children}</div>}
    </div>
  );
}

/** A long timer beside the ring is read in minutes ("38 min"), as the Timers board reads it. */
const MINUTES_FROM = 600;

function timeWords(left: number, style: string): string {
  if (left <= 0) return "Done";
  if (style !== "ring" && left >= MINUTES_FROM) return `${Math.ceil(left / 60)} min`;
  return clock(left);
}

export function TimerView(props: { node: TimerNode }) {
  const n = props.node;
  const left = current(n.remaining, useRender().now);
  const style = n.style ?? "plain";
  const time = <span class="jv-num jv-timer-time">{timeWords(left, style)}</span>;
  return (
    <div class={`jv-timer jv-timer-${style}`} role="timer" aria-label={n.label}>
      {style === "ring" ? (
        <Ring fraction={n.total ? left / n.total : 0}>
          {time}
          {n.total ? <span class="jv-ring-of">of {clock(n.total)}</span> : null}
        </Ring>
      ) : null}
      {style === "plain" && n.total ? <Ring fraction={left / n.total} small /> : null}
      <div class="jv-timer-main">
        <span class="jv-item-text">
          <b>{n.label}</b>
          {n.subtitle === undefined ? null : <small class="jv-sub">{n.subtitle}</small>}
        </span>
        {style === "bar" && n.total ? (
          <progress class="jv-bar" value={n.total - left} max={n.total} aria-label={n.label} />
        ) : null}
        {n.actions === undefined ? null : (
          <div class="jv-actions">
            {n.actions.map((b, i) => (
              <ActButton button={b} small key={i} />
            ))}
          </div>
        )}
      </div>
      {style === "ring" ? null : time}
    </div>
  );
}

export function StepsView(props: { node: StepsNode }) {
  const n = props.node;
  const [at, setAt] = useState(Math.min(n.at ?? 0, n.steps.length - 1));
  const step = n.steps[at];
  if (step === undefined) return null;
  const last = n.steps.length - 1;
  return (
    <section
      class="jv-steps"
      aria-roledescription="pager"
      aria-label={`Step ${at + 1} of ${last + 1}`}
    >
      <p class="jv-steps-count">
        Step {at + 1} of {last + 1}
      </p>
      <h2 class="jv-steps-title">{step.title}</h2>
      <p class="jv-steps-text">{step.text}</p>
      {step.timers === undefined ? null : (
        <div class="jv-chips">
          {step.timers.map((t, i) => (
            <Tap action={t.action} value={t.seconds} class="jv-chip" key={i}>
              {t.label} · {clock(t.seconds)}
            </Tap>
          ))}
        </div>
      )}
      <div class="jv-steps-nav">
        <button
          type="button"
          class="jv-hit jv-btn jv-btn-secondary"
          disabled={at === 0}
          onClick={() => setAt(at - 1)}
        >
          Back
        </button>
        <button
          type="button"
          class="jv-hit jv-btn jv-btn-secondary"
          disabled={at === last}
          onClick={() => setAt(at + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
