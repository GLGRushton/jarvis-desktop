// Your things (calm board "Your things: six plugin tiles"): at most six tiles, each a plugin's name
// and one line; a tile opens the plugin's page in a sheet. The plugin view renderer is card D-8:
// until it lands the sheet says what the plugin does and how to ask for it, nothing greyed out.

import { Drawer } from "../components/calm";
import { Icon } from "../components/Icon";
import { Empty, Loaded, StaleNote } from "../components/ui";
import { ROUTES } from "../data/routes";
import type { Catalog, CatalogEntry } from "../data/types";
import { useCore } from "../data/useCore";
import { useAddress } from "../state/hooks";
import { href, navigate } from "../state/route";
import { pluginIcon } from "./Home";

/** Contract 4.6: at most six tiles for everyone. */
export const TILE_LIMIT = 6;

function line(p: CatalogEntry): string {
  const cmd = p.commands?.[0]?.title;
  if (cmd) return `Try: “${cmd.toLowerCase()}”`;
  const screen = p.screens?.[0]?.title;
  return screen && screen !== p.title ? screen : "Ask Jarvis";
}

export function ThingsPage({ plugin }: { plugin: string | null }) {
  const entry = useCore<Catalog>(ROUTES.catalog);
  const address = useAddress();
  const sir = address ? `, ${address}` : "";
  return (
    <div className="calm-page things">
      <header className="calm-head">
        <h1 className="page-title">Your things</h1>
        <p className="calm-line voice">All in hand{sir}.</p>
      </header>
      <StaleNote entry={entry} />
      <Loaded entry={entry} reload={entry.reload} what="your things">
        {(c) => {
          const tiles = c.plugins.slice(0, TILE_LIMIT);
          const open = c.plugins.find((p) => p.plugin === plugin);
          return (
            <>
              {tiles.length === 0 ? (
                <Empty>Nothing here yet. Plugins that draw a page appear by themselves.</Empty>
              ) : (
                <ul className="thing-grid">
                  {tiles.map((t) => (
                    <li key={t.plugin}>
                      <a className="thing" href={href("things", t.plugin)} aria-label={`${t.title}: open`}>
                        <span className="thing-name">
                          <Icon name={pluginIcon(t)} size={16} />
                          {t.title}
                          <Icon name="chevron" size={14} className="thing-chev" />
                        </span>
                        <span className="thing-line small dim">{line(t)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <p className="small dim foot-note">
                Pages come from each plugin and update with it. New ones appear here by themselves.
              </p>
              {open ? (
                <Drawer label={open.title} head={<h2>{open.title}</h2>} onClose={() => navigate("/things")}>
                  <p className="small dim">Drawn by the {open.title} plugin.</p>
                  <p>
                    Its page loads here once plugin pages arrive in Jarvis Desk. Until then it works by voice
                    and in the summon bar.
                  </p>
                  {(open.commands ?? []).length > 0 ? (
                    <ul className="quiet-list">
                      {(open.commands ?? []).map((cmd) => (
                        <li key={cmd.title}>“{cmd.title}”</li>
                      ))}
                    </ul>
                  ) : null}
                  <a className="btn" href={href("things")}>
                    Back to your things
                  </a>
                </Drawer>
              ) : null}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}
