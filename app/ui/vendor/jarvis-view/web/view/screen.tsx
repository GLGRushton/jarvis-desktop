// One plugin screen: the view, drawn for a mode and a size. This is the renderer's entry; the
// page (W-10) and the desktop (D-7) give it a host.

import { useEffect, useMemo } from "preact/hooks";
import type { EmptyNode, View } from "../../contracts/view.ts";
import { HeaderView } from "./header.tsx";
import { hasMoving } from "./moving.ts";
import { Nodes } from "./node.tsx";
import { type AnyNode, drawable, isKnown, prune } from "./prune.ts";
import { Surface } from "./surface.tsx";
import { EmptyView, ErrorCard, UpdateLine } from "./text.tsx";
import type { HaWay, RenderOptions, Theme, ViewHost } from "./types.ts";

export type ViewScreenProps = RenderOptions & {
  /** `null`: the view failed validation or could not be fetched; the error card is drawn. */
  view: View | null;
  host: ViewHost;
  theme?: Theme | undefined;
  onRetry?: (() => void) | undefined;
  /** The manifest's way into Home Assistant, offered when the whole screen is one empty node. */
  way?: HaWay | undefined;
};

function rootClass(p: ViewScreenProps): string {
  const o = p.view?.options ?? {};
  const large = p.mode === "store" || o.large === true;
  const parts = ["jv-root", "jv-screen", `jv-size-${p.size}`, `jv-mode-${p.mode}`];
  if (large) parts.push("jv-large");
  if (o.hide_chrome) parts.push("jv-bare");
  return parts.join(" ");
}

/**
 * The screen's one primary action, when it is the last thing on the screen, is docked at the foot
 * where a thumb is, as the composer is. Returns how many nodes scroll above it.
 */
function dockSplit(body: readonly AnyNode[]): number {
  const last = body[body.length - 1];
  if (last === undefined || !isKnown(last) || last.type !== "actions") return body.length;
  const [b, more] = last.buttons;
  return b?.style === "primary" && more === undefined ? body.length - 1 : body.length;
}

/** The one node of a screen that has nothing else to show, when it has no action of its own. */
function loneEmpty(body: readonly AnyNode[]): EmptyNode | null {
  const [only, more] = body;
  if (only === undefined || more !== undefined || !isKnown(only) || only.type !== "empty")
    return null;
  return only.action === undefined ? only : null;
}

function Body(props: { nodes: readonly AnyNode[]; way?: HaWay | undefined }) {
  const lone = props.way === undefined ? null : loneEmpty(props.nodes);
  if (lone !== null) {
    return (
      <div class="jv-body">
        <EmptyView node={lone} way={props.way} />
      </div>
    );
  }
  const at = dockSplit(props.nodes);
  return (
    <div class="jv-body">
      <Nodes nodes={props.nodes.slice(0, at)} />
      {at === props.nodes.length ? null : (
        <div class="jv-dock">
          <Nodes nodes={props.nodes.slice(at)} />
        </div>
      )}
    </div>
  );
}

/** A7: store mode and `keep_awake` hold the screen on while the view is shown. */
function useKeepAwake(on: boolean, host: ViewHost): void {
  useEffect(() => (on ? host.keepAwake() : undefined), [on, host]);
}

export function ViewScreen(props: ViewScreenProps) {
  const { host, mode } = props;
  const view = useMemo(
    () => (props.view === null ? null : prune(props.view, mode)),
    [props.view, mode],
  );
  useKeepAwake(mode === "store" || props.view?.options?.keep_awake === true, host);
  return (
    <Surface
      host={host}
      mode={mode}
      size={props.size}
      sheet={props.sheet}
      stale={props.stale}
      theme={props.theme}
      moving={hasMoving(view)}
      class={rootClass(props)}
    >
      {view === null ? (
        <ErrorCard onRetry={props.onRetry} />
      ) : !drawable(view.schema) ? (
        <UpdateLine />
      ) : (
        <>
          <HeaderView
            header={view.header}
            onBack={host.back}
            closing={mode === "store" || view.options?.hide_chrome === true}
          />
          <Body nodes={view.body} way={props.way} />
        </>
      )}
    </Surface>
  );
}
