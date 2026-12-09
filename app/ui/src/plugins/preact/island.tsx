// The Preact islands (decision D101): the React window hands each a DOM element and plain props
// (island-api.ts); these draw plugin UI into it with the core's renderer, vendored unchanged.

import "../../../vendor/jarvis-view/web/view/view.css";
import "../../../vendor/jarvis-view/web/view/desk.css";
import "../../../vendor/jarvis-view/web/view/side-sheet.css";
import "../plugins.css";
import { render } from "preact";
import { shell } from "../../shell/commands";
import { deskHost } from "../host";
import type { IslandApi, PanelProps, TilesProps } from "../island-api";
import { installImages, onPicture } from "./images";
import { DockedScreen } from "./Panel";
import { TileRow } from "./Tiles";

/** What each mounted island draws, so it can be drawn again when a picture arrives. */
const drawn = new Map<HTMLElement, () => void>();

installImages((route) => shell.coreImage(route));
onPicture(() => {
  for (const draw of drawn.values()) draw();
});

function tiles(el: HTMLElement, props: TilesProps): void {
  // A tile has no screen of its own, so its host has no siblings to open; `navigate` opens a
  // plugin's screen in the panel.
  const host = deskHost(null, { navigate: (screen) => props.open(screen.split("/")[0] ?? "", null) });
  const draw = () => render(<TileRow {...props} host={host} />, el);
  drawn.set(el, draw);
  draw();
}

function panel(el: HTMLElement, props: PanelProps): void {
  const host = deskHost(props.screen.url);
  const draw = () => render(<DockedScreen {...props} host={host} />, el);
  drawn.set(el, draw);
  draw();
}

function unmount(el: HTMLElement): void {
  drawn.delete(el);
  render(null, el);
}

export const island = { tiles, panel, unmount } satisfies IslandApi;
