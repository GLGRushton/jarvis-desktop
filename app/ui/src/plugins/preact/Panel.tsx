// One plugin screen, docked on the right of Your things (plugin-ui.md 4.2: the desktop's panel),
// drawn by the core's renderer as the core's own wide page draws its docked panel
// (src/web/home/screen.tsx): the screen the catalogue names, its sub-views in a side sheet or in
// the panel, and the plugin's way into Home Assistant when it has nothing to show.

import { ViewScreen } from "../../../vendor/jarvis-view/web/view/screen.tsx";
import type { ViewHost } from "../../../vendor/jarvis-view/web/view/types.ts";
import type { PanelProps } from "../island-api";
import { viewOf, wayOf } from "../surface";

export function DockedScreen(props: PanelProps & { host: ViewHost }) {
  if (props.reply === undefined) return <div class="plugin-wait" aria-busy="true" />;
  const view = props.reply === null ? null : viewOf(props.reply);
  const way = props.reply === null ? null : wayOf(props.reply);
  return (
    <div class="plugin-dock-body">
      <ViewScreen
        view={view}
        way={way ?? undefined}
        host={props.host}
        mode={props.mode}
        size="regular"
        sheet="side"
        stale={props.stale}
        onRetry={props.onRetry}
      />
      <button
        type="button"
        class="plugin-close jv-hit"
        aria-label={`Close ${props.plugin.title}`}
        onClick={props.onClose}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" class="icon">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
