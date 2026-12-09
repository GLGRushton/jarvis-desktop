// A1, A6, A12: list rows and the two-column grid. A row is its title and at most one secondary
// (the calm rules); attribution and history live in the item's sheet.

import { useState } from "preact/hooks";
import type { GridNode, Item, ListNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { PluginIcon, Tap } from "./controls.tsx";

/** The tick, with the fixed optimistic update for "check": shown at once, put back on failure. */
function Check(props: { item: Item }) {
  const r = useRender();
  const check = props.item.check;
  const [shown, setShown] = useState<boolean | null>(null);
  if (check === undefined) return null;
  const checked = shown ?? check.checked;
  const tap = async () => {
    if (check.action.optimistic === "check") setShown(!checked);
    const done = await r.run(check.action, !checked);
    if (!done) setShown(null);
  };
  return (
    <span class="jv-check">
      <input
        type="checkbox"
        class="jv-hit jv-check-input"
        checked={checked}
        aria-label={check.action.label ?? props.item.title}
        disabled={r.stale}
        onChange={() => void tap()}
      />
      <span class="jv-check-box" aria-hidden="true">
        {checked ? <Icon name="check" /> : null}
      </span>
    </span>
  );
}

function Secondary(props: { item: Item }) {
  const { subtitle, meta } = props.item;
  return (
    <>
      {subtitle === undefined ? null : <small class="jv-sub">{subtitle}</small>}
      {meta?.changed_by === undefined ? null : (
        <small class="jv-sub">Changed by {meta.changed_by}</small>
      )}
    </>
  );
}

/** The quantity sits at the row's end, as a small mono pill; one of a thing needs no number. */
function Qty(props: { item: Item }) {
  const { qty } = props.item;
  if (qty === undefined || qty.value <= 1) return null;
  return (
    <span class="jv-qty">
      {qty.value}
      {qty.unit === undefined ? "" : ` ${qty.unit}`}
    </span>
  );
}

function Marks(props: { item: Item }) {
  const { meta, trailing } = props.item;
  return (
    <>
      {meta?.pending ? <span class="jv-pending" role="img" aria-label="Not saved yet" /> : null}
      {meta?.by === undefined ? null : (
        <span class="jv-initial" role="img" aria-label={`Added by ${meta.by}`}>
          {meta.by}
        </span>
      )}
      {trailing === undefined ? null : <span class="jv-trailing">{trailing}</span>}
      <Qty item={props.item} />
    </>
  );
}

export function ItemRow(props: { item: Item; cell?: boolean }) {
  const it = props.item;
  const r = useRender();
  const tap = it.open ?? it.action;
  const checked = it.check?.checked === true;
  const body = (
    <>
      {it.image === undefined ? (
        <PluginIcon name={it.icon} />
      ) : (
        <ItemImage src={r.image(it.image)} />
      )}
      <span class="jv-item-text">
        <b>{it.title}</b>
        <Secondary item={it} />
      </span>
      <Marks item={it} />
    </>
  );
  const cls = `jv-item${props.cell ? " jv-cell" : ""}${checked ? " jv-done" : ""}`;
  return (
    <li class={cls}>
      <Check item={it} />
      {tap === undefined ? (
        <div class="jv-item-main">{body}</div>
      ) : (
        <Tap action={tap} class="jv-item-main jv-item-tap">
          {body}
          {it.open === undefined ? null : <Icon name="chevron" />}
        </Tap>
      )}
      {it.qty?.step_action === undefined ? null : (
        <Tap action={it.qty.step_action} label={`One more ${it.title}`} class="jv-icon-btn">
          <Icon name="plus" />
        </Tap>
      )}
    </li>
  );
}

function ItemImage(props: { src: string | null }) {
  return props.src === null ? null : <img class="jv-thumb" src={props.src} alt="" />;
}

export function ListView(props: { node: ListNode | { items: Item[] } }) {
  return (
    <ul class="jv-list">
      {props.node.items.map((it, i) => (
        <ItemRow item={it} key={it.id ?? i} />
      ))}
    </ul>
  );
}

export function GridView(props: { node: GridNode }) {
  return (
    <ul class="jv-grid">
      {props.node.items.slice(0, 12).map((it, i) => (
        <ItemRow item={it} cell key={it.id ?? i} />
      ))}
    </ul>
  );
}
