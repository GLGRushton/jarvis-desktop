// Home (calm board "Home: one line, what needs you, four things"): the Lumen and one line, hold to
// talk or type, what needs the owner (only when something does), four of his things, and one quiet
// footer: the last exchange and the house in one line. The conversation opens in a drawer.

import { useState } from "react";
import { countdown, greeting } from "../clock";
import { AskBar, ConversationLines, HoldToTalk } from "../components/Conversation";
import { Drawer } from "../components/calm";
import { Icon, type IconName } from "../components/Icon";
import { Orb } from "../components/Orb";
import { TrustCard } from "../components/Trust";
import { money } from "../components/ui";
import { ROUTES } from "../data/routes";
import type { Budget, CatalogEntry, Health, TurnsPage } from "../data/types";
import { useCore } from "../data/useCore";
import { HomeTiles } from "../plugins/HomeTiles";
import { bySeverity, homeNeedsLine, leftMs, SEVERITY_WORD, severityOf, titleOf } from "../state/approvals";
import { useAddress, useCaption, useNow, usePending } from "../state/hooks";
import { summary } from "../state/house";
import { href, navigate } from "../state/route";
import { useDesk } from "../state/runtime";

/** How many of the owner's things Home shows (the rest are one click away in Your things). */
export const HOME_TILES = 4;
/** How many waiting items Home lists before "and N more". */
export const HOME_NEEDS = 2;

const PLUGIN_ICON: Record<string, IconName> = {
  cart: "cart",
  music: "music",
  timer: "timer",
  book: "book",
  bin: "bin",
  bulb: "bulb",
  cloud: "cloud",
};

export function pluginIcon(p: CatalogEntry): IconName {
  return PLUGIN_ICON[p.icon ?? ""] ?? "grid";
}

const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

function Stage() {
  const at = useNow(1000);
  const held = useCaption(at);
  const { pending } = usePending(at);
  // On Home the waiting list sits right below, so the Lumen stays calm and the line says how many
  // and which comes first (board "Home: one line"). The pill and flyout keep the held state.
  const c =
    held.state === "held"
      ? {
          ...held,
          state: "idle" as const,
          label: "Standing by",
          caption: homeNeedsLine(pending, NUMBER),
          spoken: true,
        }
      : held;
  const address = useAddress();
  const status = useDesk((s) => s.status);
  const trouble = status === "signed_out" || status === "unreachable" || status === "certificate_refused";
  return (
    <section className="home-stage" aria-label="Talk to Jarvis">
      <div className={`orb-frame brackets small st-${c.state}`}>
        <Orb state={c.state} size={132} scale={0.5} />
      </div>
      <h1 className="home-greeting">
        {greeting(at)}
        {address ? `, ${address}` : ""}.
      </h1>
      <div className="home-line" role="status" aria-live="polite">
        {c.state !== "idle" ? <span className={`cap st-${c.state}`}>{c.label} · </span> : null}
        <span className={c.spoken || c.state === "held" ? "voice" : "dim"}>{c.caption}</span>
      </div>
      {trouble && status ? (
        <TrustCard status={status} />
      ) : (
        <div className="home-talk">
          <HoldToTalk />
          <AskBar placeholder="Ask Jarvis anything…" talk={false} />
        </div>
      )}
    </section>
  );
}

function NeedsYou() {
  const at = useNow(1000);
  const { pending } = usePending(at);
  if (pending.length === 0) return null;
  const rest = pending.length - HOME_NEEDS;
  return (
    <section className="home-needs" aria-labelledby="home-needs-h">
      <h2 id="home-needs-h" className="cap dim">
        Needs you
      </h2>
      <ul className="rows panel-flat">
        {bySeverity(pending)
          .slice(0, HOME_NEEDS)
          .map((a) => {
            const sev = severityOf(a);
            return (
              <li key={a.id} className="row-item">
                <span className={`sev-glyph sev-${sev}`} aria-hidden="true" />
                <span className="row-title">{titleOf(a)}</span>
                <span className={`row-word sev-text-${sev}`}>{SEVERITY_WORD[sev]}</span>
                <span className="mono dim">{countdown(leftMs(a, at))} left</span>
                <a className="btn" href={href("approvals", a.id)} aria-label={`Review: ${titleOf(a)}`}>
                  Review
                </a>
              </li>
            );
          })}
      </ul>
      {rest > 0 ? (
        <a className="link small" href={href("approvals")}>
          and {rest} more
        </a>
      ) : null}
    </section>
  );
}

function Footer({ onConversation }: { onConversation: () => void }) {
  const lines = useDesk((s) => s.lines);
  const status = useDesk((s) => s.status);
  const address = useAddress();
  const health = useCore<Health>(ROUTES.health);
  const budget = useCore<Budget>(ROUTES.budget);
  const b = budget.result?.data;
  const s = summary(health.result?.data, b, status === "connected", address);
  const turns = useCore<TurnsPage>(ROUTES.turns);
  // This window's own last exchange, else the house's last turn with words (core 2026.12.9).
  const recent = turns.result?.data.turns.find((t) => t.said);
  const localYou = [...lines].reverse().find((l) => l.who === "you");
  const localJarvis = [...lines].reverse().find((l) => l.who === "jarvis");
  const lastYou = localYou ?? (recent?.said ? { text: recent.said } : undefined);
  const lastJarvis = localYou ? localJarvis : recent?.reply ? { text: recent.reply } : undefined;
  const open = () => (localYou || !recent ? onConversation() : navigate(href("conversations", recent.id)));
  return (
    <footer className="home-foot small">
      {lastYou ? (
        <p>
          <span className="dim">Last:</span> “{lastYou.text}”
          {lastJarvis ? (
            <>
              {" "}
              <span aria-hidden="true">→</span> <span className="voice">“{lastJarvis.text}”</span>
            </>
          ) : null}{" "}
          ·{" "}
          <button type="button" className="link-btn" onClick={open}>
            Open conversation
          </button>
        </p>
      ) : (
        <p>
          <button type="button" className="link-btn" onClick={onConversation}>
            This conversation
          </button>
        </p>
      )}
      <p>
        <Icon
          name={s.fine ? "check" : "info"}
          size={13}
          stroke={2.2}
          className={s.fine ? "tone-ok" : "tone-warn"}
        />{" "}
        {s.short}
        {b ? (
          <>
            {" "}
            · <span className="mono">{money(b.totalMicroUsd)}</span> of {money(b.capMicroUsd, 0)} this month
          </>
        ) : null}{" "}
        ·{" "}
        <a className="link" href={href("house")}>
          Details
        </a>
      </p>
    </footer>
  );
}

export function HomePage() {
  const [convo, setConvo] = useState(false);
  return (
    <div className="home calm-page">
      <Stage />
      <NeedsYou />
      <HomeTiles />
      <Footer onConversation={() => setConvo(true)} />
      {convo ? (
        <Drawer label="This conversation" head={<h2>This conversation</h2>} onClose={() => setConvo(false)}>
          <ConversationLines empty="Nothing said yet. Talk, or type; the words appear here." />
          <AskBar id="drawer-ask" />
          <a className="link small" href={href("conversations")}>
            All conversations
          </a>
        </Drawer>
      ) : null}
    </div>
  );
}
