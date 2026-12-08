// Simple mode (card D-10): the orb, an ask bar, up to six tiles and the person's own approvals.
// The default for anyone signed in who is not the owner. Calm: one primary action per screen.

import { useState } from "react";
import { countdown, greeting } from "../clock";
import { ConnectionChip, SafeModeBanner, UpdateBanner, WindowControls, Wordmark } from "../components/Chrome";
import { AskBar, TalkButton } from "../components/Conversation";
import { Icon } from "../components/Icon";
import { Orb } from "../components/Orb";
import { TrustCard } from "../components/Trust";
import { ROUTES } from "../data/routes";
import type { Catalog } from "../data/types";
import { useCore } from "../data/useCore";
import { openApproval } from "../pages/Approvals";
import { AccountSection, AppearanceSection, VoiceSection } from "../pages/Settings";
import { whoAsked } from "../state/approvals";
import { useAddress, useCaption, useNow, usePending, useShortWindow } from "../state/hooks";
import { href, type Route } from "../state/route";
import { useDesk } from "../state/runtime";

export const SIMPLE_TILE_LIMIT = 6;

function Held() {
  const at = useNow(1000);
  const { pending } = usePending(at);
  const [note, setNote] = useState<string | null>(null);
  const first = pending[0];
  if (!first) return null;
  return (
    <div className="held-row panel" role="status">
      <Icon name="hourglass" size={18} stroke={2} />
      <span>
        <b>{pending.length === 1 ? "1 thing needs your yes" : `${pending.length} things need your yes`}:</b>{" "}
        {first.summary} <span className="dim">({whoAsked(first)})</span> ·{" "}
        <span className="mono">{countdown(Date.parse(first.expiresAt) - at)} left</span>
        {note ? <span className="tone-bad small"> {note}</span> : null}
      </span>
      <button type="button" className="btn pri" onClick={async () => setNote(await openApproval(first.id))}>
        Review…
      </button>
    </div>
  );
}

function Tiles() {
  const catalog = useCore<Catalog>(ROUTES.catalog);
  const tiles = (catalog.result?.data.plugins ?? []).filter((p) => p.tile).slice(0, SIMPLE_TILE_LIMIT);
  if (tiles.length === 0) return null;
  return (
    <ul className="simple-tiles" aria-label="Your things">
      {tiles.map((t) => (
        <li key={t.plugin} className="panel tile">
          <div className="cap dim">{t.title}</div>
          <div className="small dim">Ask Jarvis for this one. Its tile is on the way.</div>
        </li>
      ))}
    </ul>
  );
}

function SimpleSettings() {
  return (
    <div className="simple-settings">
      <a className="btn ghost" href={href("home")}>
        <Icon name="back" size={15} />
        Back
      </a>
      <h1>Settings</h1>
      <AppearanceSection />
      <VoiceSection />
      <h2 className="cap tick">Account &amp; house</h2>
      <AccountSection />
    </div>
  );
}

export function SimpleHome({ route }: { route: Route }) {
  const at = useNow(1000);
  const c = useCaption(at);
  const short = useShortWindow();
  const address = useAddress();
  const status = useDesk((s) => s.status);
  const trouble = status === "signed_out" || status === "unreachable" || status === "certificate_refused";
  return (
    <div className="app simple">
      <a className="skip" href="#main-content">
        Skip to the page
      </a>
      <SafeModeBanner />
      <header className="topbar" data-tauri-drag-region>
        <Wordmark />
        <ConnectionChip />
        <span className="topbar-mid" data-tauri-drag-region />
        <a className="btn ghost" href={href("settings")}>
          <Icon name="gear" size={16} />
          Settings
        </a>
        <WindowControls />
      </header>
      <UpdateBanner />
      <main id="main-content" className="simple-body" tabIndex={-1}>
        {route.page === "settings" ? (
          <SimpleSettings />
        ) : (
          <>
            <Held />
            <h1 className="greeting center">
              {greeting(at)}
              {address ? `, ${address}` : ""}.
            </h1>
            <div className="stage simple-stage">
              <div className={`orb-frame st-${c.state}`}>
                <Orb state={c.state} size={short ? 184 : 240} />
              </div>
              <div className="stage-words" role="status" aria-live="polite">
                <div className={`stage-label cap st-${c.state}`}>{c.label}</div>
                <div className={`stage-caption ${c.spoken ? "voice" : ""}`}>{c.caption}</div>
              </div>
              {trouble && status ? <TrustCard status={status} /> : null}
            </div>
            <div className="simple-ask">
              <TalkButton big />
              <AskBar placeholder="Ask Jarvis" id="simple-ask" />
            </div>
            <Tiles />
            <p className="small dim center foot-note">
              Your words are private to you · <a href={href("settings")}>Settings</a>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
