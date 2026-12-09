// The plugin catalogue (`GET /ui/v1/catalog`, the core's card W-06) as the desk reads it: which
// plugins have screens this person may see, at which commit, and the address of each tile, glance
// and screen. Every address the desk fetches comes from here, never built from a name. Parsed as
// the core's own page does (src/web/home/api.ts): an entry without a plugin id or title, or a
// screen without an id, title or address, is left out rather than guessed at.

import type { Accent, CallAction } from "../../vendor/jarvis-view/contracts/controls.ts";

export interface PluginScreen {
  id: string;
  title: string;
  /** `/ui/v1/view/<plugin>/<commit>/<id>` */
  url: string;
  /** The manifest gives it a desktop panel (`desktop`), so it can be opened on its own. */
  docks: boolean;
}

/** A summon-bar command: its words, the field a typed value fills, and its signed call. */
export interface PluginCommand {
  title: string;
  field: string | null;
  action: CallAction;
}

export interface CatalogPlugin {
  plugin: string;
  /** The version serving, part of every address. */
  commit: string | null;
  title: string;
  /** A name in the core's icon set, or null. */
  icon: string | null;
  accent: Accent | null;
  tile: { url: string } | null;
  glance: { url: string; kind: string | null } | null;
  screens: PluginScreen[];
  commands: PluginCommand[];
  /** The way into Home Assistant (`ha_path` at Home Assistant's own root). */
  fallback: { ha_path: string; label: string } | null;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

const ACCENTS: readonly string[] = ["cyan", "brass", "green", "amber", "red", "blue", "neutral"];
const accentOf = (v: unknown): Accent | null =>
  typeof v === "string" && ACCENTS.includes(v) ? (v as Accent) : null;

/** A core address: under `/ui/v1/`, nothing that climbs out or leaves the path. */
const UI_URL = /^\/ui\/v1\/[A-Za-z0-9_./-]+$/;
const url = (v: unknown): string | null => {
  const u = text(v);
  return u !== null && UI_URL.test(u) && !u.split("/").includes("..") ? u : null;
};

/** The plugins in a catalogue reply, or null when it is not one. */
export function catalogOf(reply: unknown): CatalogPlugin[] | null {
  const list = rec(reply)?.plugins;
  return Array.isArray(list) ? list.flatMap(entryOf) : null;
}

function entryOf(p: unknown): CatalogPlugin[] {
  const e = rec(p);
  const plugin = text(e?.plugin);
  const title = text(e?.title);
  if (e === null || plugin === null || title === null) return [];
  const tileUrl = url(rec(e.tile)?.url);
  const glanceUrl = url(rec(e.glance)?.url);
  const f = rec(e.fallback);
  const haPath = text(f?.ha_path);
  const label = text(f?.label);
  return [
    {
      plugin,
      commit: text(e.commit),
      title,
      icon: text(e.icon),
      accent: accentOf(e.accent),
      tile: tileUrl === null ? null : { url: tileUrl },
      glance: glanceUrl === null ? null : { url: glanceUrl, kind: text(rec(e.glance)?.kind) },
      screens: (Array.isArray(e.screens) ? e.screens : []).flatMap(screenOf),
      commands: (Array.isArray(e.commands) ? e.commands : []).flatMap(commandOf),
      fallback: haPath === null || label === null ? null : { ha_path: haPath, label },
    },
  ];
}

function screenOf(s: unknown): PluginScreen[] {
  const e = rec(s);
  const id = text(e?.id);
  const title = text(e?.title);
  const u = url(e?.url);
  if (e === null || id === null || title === null || u === null) return [];
  return [{ id, title, url: u, docks: rec(e.desktop) !== null }];
}

/** Only a command the core signed can run, so one without a reference is left out. */
function commandOf(c: unknown): PluginCommand[] {
  const e = rec(c);
  const title = text(e?.title);
  const a = rec(e?.action);
  const call = text(a?.call);
  const ref = text(a?.ref);
  if (title === null || a === null || call === null || ref === null || ref === "") return [];
  const valueArg = text(a.value_arg);
  const action: CallAction = { call, ref, ...(valueArg === null ? {} : { value_arg: valueArg }) };
  return [{ title, field: text(e?.field), action }];
}

/**
 * The screen a plugin opens on: its first with a desktop panel, else its first. Undefined when it
 * has none (the core's `primaryScreen`).
 */
export function primaryScreen(p: Pick<CatalogPlugin, "screens">): PluginScreen | undefined {
  return p.screens.find((s) => s.docks) ?? p.screens[0];
}

/** The screen `id` of plugin `p`, as the catalogue lists it. */
export function screenById(p: Pick<CatalogPlugin, "screens">, id: string): PluginScreen | undefined {
  return p.screens.find((s) => s.id === id);
}

/**
 * The core's order for the household's things (R52, the core's `HOME_ORDER`): Shopping, then Music
 * & books, Timers, Reminders, Recipes and Calendar as their plugins arrive; any other plugin after
 * them, by id.
 */
export const HOME_ORDER: readonly string[] = [
  "shopping",
  "media",
  "timers",
  "reminders",
  "recipes",
  "calendar",
];

export function homeOrder<T extends { plugin: string }>(plugins: readonly T[]): T[] {
  const rank = (p: T) => {
    const i = HOME_ORDER.indexOf(p.plugin);
    return i === -1 ? HOME_ORDER.length : i;
  };
  return [...plugins].sort((a, b) => rank(a) - rank(b) || a.plugin.localeCompare(b.plugin));
}

/** A plugin worth a tile: it has a tile or something to open. */
export function hasThing(p: CatalogPlugin): boolean {
  return p.tile !== null || p.screens.length > 0;
}

/** The line under a plugin's name when it sent no tile: a command to try, else its first screen. */
export function quietLine(p: CatalogPlugin): string {
  const cmd = p.commands[0]?.title;
  if (cmd) return `Try: “${cmd.toLowerCase()}”`;
  const screen = primaryScreen(p)?.title;
  return screen && screen !== p.title ? screen : "Ask Jarvis";
}
