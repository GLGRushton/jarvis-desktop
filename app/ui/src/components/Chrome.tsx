// The main window's frame: the HTML title bar (D48), the calm nav rail, and the app-wide banners
// (safe mode, update). Banners only when something needs the person (contract 4.6).

import { useState } from "react";
import { shell, soft } from "../shell/commands";
import type { Status } from "../shell/types";
import { desk } from "../state/desk";
import { useAddress, useMode, useNow, usePending, useSafeMode } from "../state/hooks";
import { href, type PageId } from "../state/route";
import { useAppInfo, useDesk } from "../state/runtime";
import { Icon, type IconName } from "./Icon";

const CONNECTION: Record<Status, { word: string; tone: string }> = {
  connected: { word: "House connected", tone: "ok" },
  connecting: { word: "Connecting…", tone: "info" },
  unreachable: { word: "No connection", tone: "bad" },
  certificate_refused: { word: "Certificate refused", tone: "warn" },
  signed_out: { word: "Signed out", tone: "warn" },
  not_set_up: { word: "Not connected yet", tone: "muted" },
};

export function ConnectionChip() {
  const status = useDesk((s) => s.status);
  const c = status ? CONNECTION[status] : { word: "Starting…", tone: "muted" };
  return (
    <span className={`chip conn tone-${c.tone}`} role="status">
      <span className="dot" aria-hidden="true" />
      {c.word}
    </span>
  );
}

export function Wordmark() {
  const voice = useDesk((s) => s.voice);
  return (
    <span className="wordmark">
      JARVIS
      <span className={`wordmark-dot st-${voice}`} aria-hidden="true" />
    </span>
  );
}

/**
 * Minimise, maximise and close for the frameless main window (D48). Close hides to the tray; Quit
 * is in the tray. In a plain browser the commands answer from the fixture shell.
 */
export function WindowControls() {
  const [max, setMax] = useState(false);
  return (
    <div className="winctl">
      <button
        type="button"
        className="winbtn"
        aria-label="Minimise"
        title="Minimise"
        onClick={() => void soft(() => shell.windowMinimise())}
      >
        <Icon name="minimise" size={14} />
      </button>
      <button
        type="button"
        className="winbtn"
        aria-label={max ? "Restore" : "Maximise"}
        title={max ? "Restore" : "Maximise"}
        onClick={() =>
          void shell
            .windowToggleMaximise()
            .then((m) => setMax(Boolean(m)))
            .catch(() => {})
        }
      >
        <Icon name={max ? "restore" : "maximise"} size={13} />
      </button>
      <button
        type="button"
        className="winbtn close"
        aria-label="Hide to the tray"
        title="Hide to the tray"
        onClick={() => void soft(() => shell.windowClose())}
      >
        <Icon name="cross" size={14} />
      </button>
    </div>
  );
}

/** The connection as a dot with words for assistive tech and a tooltip; "Starting…" until known. */
export function ConnectionDot() {
  const status = useDesk((s) => s.status);
  const c = status ? CONNECTION[status] : { word: "Starting…", tone: "muted" };
  return (
    <span className={`conn-dot tone-${c.tone}`} role="img" aria-label={c.word} title={c.word}>
      <span className="dot" aria-hidden="true" />
    </span>
  );
}

/**
 * The main window's HTML title bar (D48): wordmark, the connection, the summon button, and the
 * window buttons. The bar and its empty parts drag the window; a double-click maximises.
 */
export function TitleBar({ onSummon }: { onSummon?: () => void }) {
  const { hotkey } = useAppInfo();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <span className="titlebar-brand" data-tauri-drag-region>
        <Wordmark />
        <ConnectionDot />
      </span>
      <div className="titlebar-mid" data-tauri-drag-region>
        {onSummon ? (
          <button type="button" className="summon-btn" onClick={onSummon} aria-keyshortcuts="Control+K">
            <span>
              <Icon name="search" size={14} stroke={2} />
              Ask or jump
            </span>
            <kbd>{hotkey ? hotkey.replace(/\+/g, " ") : "Ctrl K"}</kbd>
          </button>
        ) : null}
      </div>
      <WindowControls />
    </header>
  );
}

interface NavItem {
  id: PageId;
  label: string;
  icon: IconName;
}

/** The calm rail (contract 4.6): seven places, no counts, one dot only where something waits. */
export const NAV: NavItem[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "conversations", label: "Conversations", icon: "chat" },
  { id: "approvals", label: "Needs you", icon: "hourglass" },
  { id: "activity", label: "Activity", icon: "pulse" },
  { id: "jarvis", label: "Jarvis", icon: "spark" },
  { id: "things", label: "Your things", icon: "grid" },
];

function NavLink({ item, current, waiting }: { item: NavItem; current: boolean; waiting?: boolean }) {
  return (
    <a
      className={`nav ${current ? "on" : ""}`}
      href={href(item.id)}
      aria-current={current ? "page" : undefined}
    >
      <Icon name={item.icon} size={16} />
      <span className="nav-label">{item.label}</span>
      {waiting ? (
        <span className="nav-dot" role="img" aria-label="Something is waiting" title="Something is waiting" />
      ) : null}
    </a>
  );
}

export function NavRail({ page }: { page: PageId }) {
  const at = useNow(5000);
  const { pending } = usePending(at);
  const { who } = useMode();
  return (
    <nav className="rail" aria-label="Main">
      {NAV.map((i) => (
        <NavLink
          key={i.id}
          item={i}
          current={page === i.id || (i.id === "home" && page === "house")}
          waiting={i.id === "approvals" && pending.length > 0}
        />
      ))}
      <div className="rail-fill" />
      <NavLink item={{ id: "thispc", label: "This PC", icon: "monitor" }} current={page === "thispc"} />
      <NavLink item={{ id: "settings", label: "Settings", icon: "gear" }} current={page === "settings"} />
      <div className="rail-user">
        <span className="avatar" aria-hidden="true">
          {(who?.name ?? "You").slice(0, 1).toUpperCase()}
        </span>
        <div>
          Signed in as {who?.name && !who.is_owner ? who.name : "you"}
          <div className="dim small">{who ? (who.is_owner ? "Owner" : "Household") : "Checking…"}</div>
        </div>
      </div>
    </nav>
  );
}

/** The hazard stripe and banner shown on every screen while the house is in safe mode. */
export function SafeModeBanner({ onWhy }: { onWhy?: () => void }) {
  const safe = useSafeMode();
  if (!safe) return null;
  return (
    <>
      <div className="hazard" aria-hidden="true" />
      <div className="banner banner-safe" role="status">
        <Icon name="shield" size={16} />
        <span>
          <b>Safe mode:</b> stock assistant only. Only the owner can end it, on the house's page.
        </span>
        {onWhy ? (
          <button type="button" className="btn" onClick={onWhy}>
            Why am I in safe mode?
          </button>
        ) : null}
      </div>
    </>
  );
}

/** The in-character update line, with its one way forward. */
export function UpdateBanner() {
  const update = useDesk((s) => s.update);
  const address = useAddress();
  if (!update) return null;
  const sir = address ? `, ${address}` : "";
  if (update.kind === "available") {
    return (
      <div className="banner banner-update" role="status">
        <Icon name="up" size={16} />
        <span>
          <span className="voice">A newer build of me is ready{sir}.</span>{" "}
          <span className="mono small">Jarvis Desk {update.version} · signature checked on install</span>
        </span>
        <button
          type="button"
          className="btn pri"
          onClick={() =>
            shell
              .installUpdate()
              .catch((e: unknown) =>
                desk.dispatch({ type: "update", update: { kind: "failed", message: String(e) } }),
              )
          }
        >
          Install and restart
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => desk.dispatch({ type: "update_dismissed" })}
        >
          Later
        </button>
      </div>
    );
  }
  if (update.kind === "installing") {
    return (
      <div className="banner banner-update" role="status">
        <Icon name="refresh" size={16} />
        <span>
          Installing {update.version}. Jarvis Desk will restart in a moment; the house keeps listening on its
          satellites.
        </span>
      </div>
    );
  }
  if (update.kind === "failed") {
    return (
      <div className="banner banner-bad" role="alert">
        <Icon name="cross" size={16} />
        <span>The update didn't install: {update.message}</span>
        <button type="button" className="btn" onClick={() => void shell.checkForUpdate()}>
          Check again
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => desk.dispatch({ type: "update_dismissed" })}
        >
          Dismiss
        </button>
      </div>
    );
  }
  return null;
}
