// The small controls every node uses. Every one carries a name (its words or an aria-label) and
// the `jv-hit` class, which keeps it at least 44 px each way (tokens: --target-min).

import type { ComponentChildren } from "preact";
import type { Action, ArgValue, Button, Chip } from "../../contracts/controls.ts";
import { Icon, isIconName } from "../icons/index.ts";
import { useRender } from "./context.ts";

/** A plugin's icon name, drawn only when it is in the core's set: otherwise nothing. */
export function PluginIcon(props: { name: string | undefined; label?: string }) {
  if (props.name === undefined || !isIconName(props.name)) return null;
  return props.label === undefined ? (
    <Icon name={props.name} />
  ) : (
    <Icon name={props.name} label={props.label} />
  );
}

/** The name of an action for a screen reader when it has no words of its own. */
export function actionName(action: Action, fallback: string): string {
  return action.label ?? fallback;
}

type TapProps = {
  action: Action;
  value?: ArgValue | undefined;
  label?: string | undefined;
  class: string;
  children: ComponentChildren;
  pressed?: boolean | undefined;
};

/** A button that runs an action through the core. */
export function Tap(props: TapProps) {
  const r = useRender();
  return (
    <button
      type="button"
      class={`jv-hit ${props.class}`}
      disabled={r.stale}
      aria-label={props.label}
      aria-pressed={props.pressed}
      onClick={() => void r.run(props.action, props.value)}
    >
      {props.children}
    </button>
  );
}

export function ActButton(props: { button: Button; small?: boolean }) {
  const b = props.button;
  const style = b.style ?? "secondary";
  return (
    <Tap action={b.action} class={`jv-btn jv-btn-${style}${props.small ? " jv-btn-sm" : ""}`}>
      <PluginIcon name={b.icon} />
      <span>{b.label}</span>
    </Tap>
  );
}

export function IconTap(props: { icon: string; label: string; action: Action; class?: string }) {
  return (
    <Tap action={props.action} label={props.label} class={`jv-icon-btn ${props.class ?? ""}`}>
      <PluginIcon name={props.icon} />
      {isIconName(props.icon) ? null : <span aria-hidden="true">{props.label.slice(0, 1)}</span>}
    </Tap>
  );
}

export function ChipTap(props: { chip: Chip }) {
  const c = props.chip;
  const cls = `jv-chip${c.selected ? " jv-on" : ""}`;
  if (c.action === undefined) {
    return <span class={cls}>{c.label}</span>;
  }
  return (
    <Tap action={c.action} class={cls} pressed={c.selected}>
      {c.label}
    </Tap>
  );
}
