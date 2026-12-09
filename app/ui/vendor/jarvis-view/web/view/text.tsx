// Nodes that are mostly words, and the two lines the core writes itself: the error card and the
// "update the app" line. Plugin text is only ever a text child: Preact escapes it.

import type {
  EmptyNode,
  FactsNode,
  ImageNode,
  NoticeNode,
  TextNode,
  UnknownNode,
} from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { ActButton } from "./controls.tsx";
import { haPath } from "./safe.ts";
import type { HaWay } from "./types.ts";

export const UPDATE_LINE = "Update the app to see this properly";
export const ERROR_TEXT = "This screen could not be drawn.";

export function TextView(props: { node: TextNode }) {
  const style = props.node.style ?? "body";
  return <p class={`jv-text jv-text-${style}`}>{props.node.text}</p>;
}

export function FactsView(props: { node: FactsNode }) {
  return (
    <dl class="jv-facts">
      {props.node.facts.map((f, i) => (
        <div class="jv-fact" key={i}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const NOTICE_ICON = { info: "info", warning: "alert", error: "alert", ok: "check" } as const;

export function NoticeView(props: { node: NoticeNode }) {
  const n = props.node;
  return (
    <div class={`jv-notice jv-notice-${n.kind}`} role={n.kind === "error" ? "alert" : "status"}>
      <Icon name={NOTICE_ICON[n.kind]} />
      <p>{n.text}</p>
      {n.action === undefined ? null : <ActButton button={n.action} small />}
    </div>
  );
}

/**
 * The plugin's words, then its one action. A screen that is only this, with no action of its own,
 * is given the manifest's way into Home Assistant instead (`way`), drawn by the core: a plugin never
 * writes a link.
 */
export function EmptyView(props: { node: EmptyNode; way?: HaWay | undefined }) {
  const n = props.node;
  const path = props.way === undefined ? null : haPath(props.way.ha_path);
  return (
    <div class="jv-empty">
      <p>{n.text}</p>
      {n.action !== undefined ? (
        <ActButton button={n.action} />
      ) : path === null || props.way === undefined ? null : (
        <a class="jv-hit jv-btn jv-btn-secondary jv-way" href={path} target="_top">
          {props.way.label}
        </a>
      )}
    </div>
  );
}

export function ImageView(props: { node: ImageNode }) {
  const src = useRender().image(props.node.image);
  if (src === null) return null;
  return <img class="jv-image" src={src} alt={props.node.alt} />;
}

/** A node from a later minor version: its fallback text and the update line, nothing else. */
export function UnknownView(props: { node: UnknownNode }) {
  const text = typeof props.node.fallback === "string" ? props.node.fallback : "";
  return (
    <div class="jv-fallback">
      {text === "" ? null : <p>{text}</p>}
      <UpdateLine />
    </div>
  );
}

export function UpdateLine() {
  return <p class="jv-update">{UPDATE_LINE}</p>;
}

/** Drawn in place of a view that failed validation or could not be fetched: never half a view. */
export function ErrorCard(props: { onRetry?: (() => void) | undefined }) {
  return (
    <div class="jv-error" role="alert">
      <Icon name="alert" />
      <p>{ERROR_TEXT}</p>
      {props.onRetry === undefined ? null : (
        <button type="button" class="jv-hit jv-btn jv-btn-secondary" onClick={props.onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
