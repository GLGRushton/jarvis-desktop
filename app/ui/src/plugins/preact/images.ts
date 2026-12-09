// Pictures in plugin screens (decision D102). The renderer draws `<img src>` with the relative path
// the host gave it (its safePath allows nothing else); in the app that path would point at the
// window's own files, not the core. So before Preact creates an <img> whose source is a core
// picture, this swaps in the picture itself as a `data:` URL, read through the shell's
// `core_image` (Home Assistant ingress, as the person). Until it has arrived the <img> has no
// source, so the window never asks its own origin for it; when it arrives the islands draw again.

import { options, type VNode } from "preact";
import { imageRoute } from "../host";

type Load = (route: string) => Promise<string | null>;

const ready = new Map<string, string>();
const asked = new Set<string>();
const redraws = new Set<() => void>();
let load: Load | null = null;
let installed = false;

/** Start swapping pictures, loading each with `loader` (the shell's `core_image`). */
export function installImages(loader: Load): void {
  load = loader;
  if (installed) return;
  installed = true;
  const before = options.vnode;
  options.vnode = (vnode: VNode) => {
    if (vnode.type === "img") swap(vnode.props as { src?: unknown });
    before?.(vnode);
  };
}

/** Called after a picture arrives; returns the way to stop. */
export function onPicture(redraw: () => void): () => void {
  redraws.add(redraw);
  return () => redraws.delete(redraw);
}

function swap(props: { src?: unknown }): void {
  if (typeof props.src !== "string") return;
  const route = imageRoute(props.src);
  if (route === null) return;
  const url = ready.get(route);
  if (url !== undefined) {
    props.src = url;
    return;
  }
  delete props.src;
  if (load === null || asked.has(route)) return;
  asked.add(route);
  void load(route)
    .catch(() => null)
    .then((got) => {
      if (got === null || !got.startsWith("data:image/")) return;
      ready.set(route, got);
      for (const r of redraws) r();
    });
}

/** Forget every picture (tests). */
export function resetImages(): void {
  ready.clear();
  asked.clear();
}
