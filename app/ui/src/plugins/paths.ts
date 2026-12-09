// Where a plugin's screen opens in the window: Your things with it docked, `#/things/<plugin>` for
// its primary screen and `#/things/<plugin>/<screen>` for another that docks.

export function thingPath(plugin: string, screen: string | null): string {
  const p = encodeURIComponent(plugin);
  return screen === null ? `/things/${p}` : `/things/${p}/${encodeURIComponent(screen)}`;
}

/** The plugin and screen named by the Your things page's parameter (`shopping`, `shopping/list`). */
export function thingOf(param: string | null): { plugin: string; screen: string | null } | null {
  if (!param) return null;
  const [plugin = "", screen] = param.split("/");
  return plugin === "" ? null : { plugin, screen: screen || null };
}
