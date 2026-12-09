// What a mode removes before anything is drawn (plugin-ui.md 4.5). Simple mode is not a reduced
// full mode drawn smaller: the detail is never in the tree at all, so it cannot leak through a
// style or a screen reader.

import type { Header, OverflowEntry } from "../../contracts/controls.ts";
import type { Item, UnknownNode, View, ViewNode } from "../../contracts/view.ts";
import type { Mode } from "./types.ts";

/** The node types of `jarvis.view/1.0`. Anything else is from a later minor version. */
export const KNOWN_TYPES: ReadonlySet<string> = new Set([
  "text",
  "facts",
  "section",
  "list",
  "item",
  "grid",
  "toggle",
  "chips",
  "input",
  "actions",
  "progress",
  "timer",
  "media",
  "image",
  "notice",
  "empty",
  "composer",
  "steps",
]);

export type AnyNode = ViewNode | UnknownNode;

export function isKnown(node: AnyNode): node is ViewNode {
  return KNOWN_TYPES.has(node.type);
}

/** `jarvis.view/1` and `jarvis.view/1.4` are drawn; another major version is not. */
export function drawable(schema: string): boolean {
  return /^jarvis\.(view|tile)\/1(\.\d{1,3})?$/.test(schema);
}

/** Canvases are tier 2 (plugin-ui.md 5): never in simple mode, whatever the plugin asks. */
export function canvasAllowed(mode: Mode): boolean {
  return mode !== "simple";
}

const kept = (mode: Mode) => (n: { importance?: "detail" }) =>
  mode !== "simple" || n.importance !== "detail";

function pruneItems(items: Item[], mode: Mode): Item[] {
  return items.filter(kept(mode));
}

export function pruneNodes(nodes: readonly AnyNode[], mode: Mode): AnyNode[] {
  const out: AnyNode[] = [];
  for (const node of nodes) {
    if (!kept(mode)(node as { importance?: "detail" })) continue;
    if (!isKnown(node)) out.push(node);
    else if (node.type === "section") {
      out.push({ ...node, children: pruneNodes(node.children, mode) as ViewNode[] });
    } else if (node.type === "list" || node.type === "grid") {
      out.push({ ...node, items: pruneItems(node.items, mode) });
    } else out.push(node);
  }
  return out;
}

export function pruneOverflow(entries: readonly OverflowEntry[] | undefined, mode: Mode) {
  return (entries ?? []).filter((e) => mode !== "simple" || e.mode !== "full");
}

export function pruneHeader(header: Header, mode: Mode): Header {
  const overflow = pruneOverflow(header.overflow, mode);
  const { overflow: _drop, ...rest } = header;
  return overflow.length > 0 ? { ...rest, overflow } : rest;
}

/** The view as the mode shows it. */
export function prune(view: View, mode: Mode): View {
  return { ...view, header: pruneHeader(view.header, mode), body: pruneNodes(view.body, mode) };
}

/** True when some node in the view needs a newer client than this one. */
export function needsUpdate(nodes: readonly AnyNode[]): boolean {
  return nodes.some(
    (n) => !isKnown(n) || (n.type === "section" && needsUpdate(n.children as AnyNode[])),
  );
}
