// Sections (A2 tray, A3 sticky header and reorder). Reorder is the owner's: it is drawn only in
// full mode, as up and down buttons (the accessible form; drag can join them later).

import type { SectionNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { Tap } from "./controls.tsx";
import type { AnyNode } from "./prune.ts";

/** Where this section may move: the id it would go before (`null`: to the end). */
export type Move = { up?: string; down?: string | null };

function Heading(props: { node: SectionNode; move?: Move | undefined }) {
  const n = props.node;
  const r = useRender();
  const reorder = r.mode === "full" ? n.reorder : undefined;
  const title = n.title ?? "";
  return (
    <div class={`jv-sec-head${n.sticky ? " jv-sticky" : ""}`}>
      <h2 class="jv-sec-title">{n.title}</h2>
      {n.subtitle === undefined ? null : <span class="jv-sec-sub">{n.subtitle}</span>}
      {n.count === undefined ? null : <span class="jv-count">{n.count}</span>}
      {reorder === undefined || props.move?.up === undefined ? null : (
        <Tap
          action={reorder.action}
          value={props.move.up}
          label={`Move ${title} up`}
          class="jv-icon-btn jv-up"
        >
          <Icon name="back" />
        </Tap>
      )}
      {reorder === undefined || props.move?.down === undefined ? null : (
        <Tap
          action={reorder.action}
          value={props.move.down}
          label={`Move ${title} down`}
          class="jv-icon-btn jv-down"
        >
          <Icon name="back" />
        </Tap>
      )}
    </div>
  );
}

export function SectionView(props: { node: SectionNode; move?: Move | undefined }) {
  const n = props.node;
  const r = useRender();
  const children = r.nodes(n.children as AnyNode[]);
  if (n.tray !== undefined) {
    const count = r.mode === "simple" ? `(${n.tray.count})` : `· ${n.tray.count}`;
    return (
      <details class="jv-section jv-tray" open={!n.tray.collapsed}>
        <summary class="jv-hit jv-tray-head">
          <span class="jv-check-box jv-on" aria-hidden="true">
            <Icon name="check" />
          </span>
          <span class="jv-tray-label">
            {n.title ?? "Done"} {count}
          </span>
          <Icon name="down" />
        </summary>
        {children}
        {n.tray.clear === undefined ? null : (
          <Tap action={n.tray.clear} class="jv-btn jv-btn-quiet">
            {n.tray.clear.label ?? "Clear"}
          </Tap>
        )}
      </details>
    );
  }
  return (
    <section class="jv-section" aria-label={n.title}>
      {n.title === undefined ? null : <Heading node={n} move={props.move} />}
      {children}
    </section>
  );
}

/** For each section among `nodes` with an id and a reorder action: where up and down would go. */
export function moves(nodes: readonly AnyNode[]): Map<number, Move> {
  const ids: Array<[number, string]> = [];
  nodes.forEach((n, i) => {
    if (n.type === "section" && typeof n.id === "string" && "reorder" in n && n.reorder) {
      ids.push([i, n.id]);
    }
  });
  const out = new Map<number, Move>();
  ids.forEach(([index], k) => {
    const move: Move = {};
    const before = ids[k - 1];
    if (before !== undefined) move.up = before[1];
    if (k < ids.length - 1) move.down = ids[k + 2]?.[1] ?? null;
    out.set(index, move);
  });
  return out;
}
