// The header (calm rules): back, title, at most one icon action, then the core-drawn overflow
// menu. The menu's entries are the plugin's; the menu itself is ours.

import { useEffect, useRef, useState } from "preact/hooks";
import type { Header, OverflowEntry } from "../../contracts/controls.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { IconTap, PluginIcon } from "./controls.tsx";

export function OverflowMenu(props: { entries: OverflowEntry[]; onClose: () => void }) {
  const r = useRender();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div
      class="jv-menu"
      role="menu"
      aria-label="More options"
      onKeyDown={(e) => {
        if (e.key === "Escape") props.onClose();
      }}
    >
      {props.entries.map((entry, i) => (
        <button
          type="button"
          role="menuitem"
          class="jv-hit jv-menu-item"
          ref={i === 0 ? first : null}
          disabled={r.stale}
          key={i}
          onClick={() => {
            props.onClose();
            void r.run(entry.action);
          }}
        >
          <PluginIcon name={entry.icon} />
          <span>{entry.label}</span>
        </button>
      ))}
    </div>
  );
}

type HeaderProps = {
  header: Header;
  /** The back arrow (or a sheet's close). Absent: none is drawn. */
  onBack?: (() => void) | undefined;
  backLabel?: string;
  /** Store mode leaves with a cross, as a sheet does. */
  closing?: boolean;
  level?: 1 | 2;
};

/** The way out: a screen's host always has one on the phone (back to Home), so it is drawn. */
function BackButton(props: { label: string; cross: boolean; onBack: () => void }) {
  return (
    <button
      type="button"
      class="jv-hit jv-icon-btn"
      aria-label={props.label}
      onClick={props.onBack}
    >
      <Icon name={props.cross ? "close" : "back"} />
    </button>
  );
}

export function HeaderView(props: HeaderProps) {
  const h = props.header;
  const [menu, setMenu] = useState(false);
  const overflow = h.overflow ?? [];
  const Title = props.level === 2 ? "h2" : "h1";
  const cross = props.backLabel !== undefined || props.closing === true;
  return (
    <header class="jv-head">
      {props.onBack === undefined ? null : (
        <BackButton label={props.backLabel ?? "Back to Home"} cross={cross} onBack={props.onBack} />
      )}
      <div class="jv-head-text">
        <Title class="jv-title">{h.title}</Title>
        {h.subtitle === undefined ? null : <p class="jv-head-sub">{h.subtitle}</p>}
      </div>
      {h.action === undefined ? null : (
        <IconTap icon={h.action.icon} label={h.action.label} action={h.action.action} />
      )}
      {overflow.length === 0 ? null : (
        <button
          type="button"
          class="jv-hit jv-icon-btn"
          aria-label="More options"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Icon name="more" />
        </button>
      )}
      {menu ? <OverflowMenu entries={overflow} onClose={() => setMenu(false)} /> : null}
    </header>
  );
}
