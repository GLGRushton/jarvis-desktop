// Home's row of four things (the calm Home board): the first four of the owner's plugins in the
// core's order, each its plugin's own tile. A tap opens the plugin's screen in Your things.

import { useMemo } from "react";
import { navigate } from "../state/route";
import { Island } from "./Island";
import type { TilesProps } from "./island-api";
import { thingPath } from "./paths";
import { useThings } from "./useThings";

export function HomeTiles({ mode = "full" }: { mode?: "full" | "simple" }) {
  const things = useThings();
  const props = useMemo(
    (): TilesProps => ({
      variant: "home",
      slots: things.slots,
      stale: things.stale,
      mode,
      current: null,
      open: (plugin, screen) => navigate(thingPath(plugin, screen)),
    }),
    [things.slots, things.stale, mode],
  );
  if (things.slots.length === 0) return null;
  return (
    <section className="home-plugins" aria-label="Your things">
      <Island kind="tiles" props={props} />
    </section>
  );
}
