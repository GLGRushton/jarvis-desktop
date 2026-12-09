// Controls that take a value: the toggle, the typed input and slider, chips and button rows.

import { useId, useState } from "preact/hooks";
import type { Button } from "../../contracts/controls.ts";
import type { ActionsNode, ChipsNode, InputNode, ToggleNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { ActButton, ChipTap, PluginIcon, Tap } from "./controls.tsx";

export function ToggleView(props: { node: ToggleNode }) {
  const n = props.node;
  const r = useRender();
  const [shown, setShown] = useState<boolean | null>(null);
  const on = shown ?? n.on;
  const tap = async () => {
    if (n.action.optimistic === "toggle") setShown(!on);
    if (!(await r.run(n.action, !on))) setShown(null);
  };
  return (
    <div class="jv-toggle">
      <span class="jv-item-text">
        <b>{n.label}</b>
        {n.subtitle === undefined ? null : <small class="jv-sub">{n.subtitle}</small>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={n.label}
        class={`jv-hit jv-switch${on ? " jv-on" : ""}`}
        disabled={r.stale}
        onClick={() => void tap()}
      />
    </div>
  );
}

function numberOf(text: string): number | null {
  const v = Number(text);
  return text.trim() === "" || !Number.isFinite(v) ? null : v;
}

export function InputView(props: { node: InputNode }) {
  const n = props.node;
  const r = useRender();
  const commit = (text: string) => {
    const value = n.kind === "text" ? text : numberOf(text);
    if (value !== null) void r.run(n.action, value);
  };
  const id = useId();
  const shared = {
    id,
    value: n.value,
    disabled: r.stale,
    onChange: (e: { currentTarget: HTMLInputElement }) => commit(e.currentTarget.value),
  };
  return (
    <div class="jv-input">
      <label class="jv-input-label" for={id}>
        {n.label}
      </label>
      {n.kind === "slider" ? (
        <input
          class="jv-hit jv-range"
          type="range"
          min={n.min}
          max={n.max}
          step={n.step}
          {...shared}
        />
      ) : n.kind === "number" ? (
        <input
          class="jv-hit jv-field"
          type="number"
          min={n.min}
          max={n.max}
          step={n.step}
          placeholder={n.placeholder}
          {...shared}
        />
      ) : (
        <input class="jv-hit jv-field" type="text" placeholder={n.placeholder} {...shared} />
      )}
    </div>
  );
}

export function ChipsView(props: { node: ChipsNode }) {
  return (
    <div class="jv-chips">
      {props.node.chips.map((c, i) => (
        <ChipTap chip={c} key={i} />
      ))}
    </div>
  );
}

/**
 * A lone secondary button that opens another page goes somewhere rather than doing something, so
 * it is drawn as the kit's row: its words at the start and a chevron at the end.
 */
function goRow(node: ActionsNode): Button | undefined {
  const [b, more] = node.buttons;
  if (b === undefined || more !== undefined || (b.style ?? "secondary") !== "secondary") return;
  return "open" in b.action && b.action.present === "page" ? b : undefined;
}

export function ActionsView(props: { node: ActionsNode }) {
  const b = goRow(props.node);
  if (b !== undefined) {
    return (
      <div class="jv-actions">
        <Tap action={b.action} class="jv-btn jv-btn-secondary jv-go">
          <PluginIcon name={b.icon} />
          <span>{b.label}</span>
          <Icon name="chevron" />
        </Tap>
      </div>
    );
  }
  return (
    <div class="jv-actions">
      {props.node.buttons.map((b, i) => (
        <ActButton button={b} key={i} />
      ))}
    </div>
  );
}
