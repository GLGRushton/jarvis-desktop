// Writes the fixture shell's plugin answers (src/plugins/fixtures/*.json) with the core's own
// builders: the core's UI service (`createUiService`, through its test `setup`) serves the
// catalogue, each tile, glance and screen, so every envelope has exactly the fields the core sends
// (`{plugin, commit, surface, mode, tile | view, fallback?}`, or `{..., error}`), and every view
// passes the core's own schema validation on the way. The plugins answer with fictional content:
//   - "idle": what the owner's box answered on 9 December 2026, item for item in shape, with
//     fictional items (no speakers, nothing running, four things to buy);
//   - "busy": the core's own validated board and tile fixtures (src/ui/validate/fixtures), so a
//     playing book, a running timer and a longer list can be drawn without inventing a shape.
// Every call action is signed by the core's own `signActions` (bound arguments taken out, as the
// core does for the person and session asking), then its reference is replaced by the fixed test
// reference `v1.test-payload.test-signature`; the commit is a fictional one.
//
//   node scripts/plugin-fixtures.mjs --core <path to a jarvis-core checkout>
//
// The core is private, so this runs by hand (like the core's export-renderer.ts); CI only reads
// what it wrote. Node 24 or later (it imports the core's TypeScript directly).

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const at = process.argv.indexOf("--core");
const core = at > 0 ? process.argv[at + 1] : undefined;
if (!core) {
  process.stderr.write("usage: node scripts/plugin-fixtures.mjs --core <jarvis-core checkout>\n");
  process.exit(2);
}
const out = join(import.meta.dirname, "..", "src", "plugins", "fixtures");
const load = (p) => import(pathToFileURL(join(core, p)).href);

const { plugin, EXAMPLE_COMMIT } = await load("src/plugins/fixtures/manifests.ts");
const { withUi } = await load("src/plugins/fixtures/ui-manifest.ts");
const { grantUiFor } = await load("src/plugins/index.ts");
const { setup, as, OWNER_ID } = await load("src/ui/serve/fixtures/setup.ts");
const { ok, err } = await load("src/util/index.ts");
const { signActions } = await load("src/ui/act/sign.ts");

/** A fictional commit: 40 hex digits that are plainly not a real one. */
export const FIXTURE_COMMIT = "f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7f1c7";
export const TEST_REF = "v1.test-payload.test-signature";
const OWNER = ["owner", "adult", "child"];

const coreJson = (p) => JSON.parse(readFileSync(join(core, "src/ui/validate/fixtures", p), "utf8"));

// The three plugins the box serves today, as its catalogue lists them.
const UI = {
  media: {
    title: "Music & books",
    icon: "music",
    accent: "cyan",
    tile: { tool: "ui_tile", roles: OWNER, size: ["1x1", "2x1"] },
    glance: { tool: "ui_tile", kind: "now_playing", roles: OWNER },
    screens: [
      {
        id: "player",
        title: "Music & books",
        tool: "ui_view",
        roles: OWNER,
        desktop: { panel: ["regular", "wide"], dock: "right" },
        modes: ["full", "simple"],
      },
      { id: "browse", title: "Continue", tool: "ui_view", roles: OWNER, modes: ["full"] },
    ],
    commands: [],
    actions: ["ui_act"],
    fallback: { ha_path: "/media-browser", label: "Open the music in Home Assistant" },
  },
  shopping: {
    title: "Shopping",
    icon: "cart",
    accent: "green",
    tile: { tool: "ui_tile", roles: OWNER, size: ["1x1", "2x1"] },
    screens: [
      {
        id: "list",
        title: "Shopping",
        tool: "ui_view",
        roles: OWNER,
        desktop: { panel: ["regular", "wide"], dock: "right" },
        modes: ["full", "simple", "store"],
      },
      { id: "store", title: "Shop mode", tool: "ui_view", roles: OWNER, modes: ["store"] },
      { id: "staples", title: "Staples", tool: "ui_view", roles: OWNER, modes: ["full"] },
      { id: "item", title: "Item", tool: "ui_view", roles: OWNER, modes: ["full"] },
    ],
    commands: [{ title: "Add to shopping list", tool: "ui_add", field: "text" }],
    actions: ["ui_add", "ui_act"],
    fallback: { ha_path: "/todo?entity_id=todo.shopping", label: "Open the list in Home Assistant" },
  },
  timers: {
    title: "Timers",
    icon: "timer",
    accent: "amber",
    tile: { tool: "ui_tile", roles: OWNER, size: ["1x1"] },
    glance: { tool: "ui_tile", kind: "countdown", roles: OWNER },
    screens: [
      {
        id: "timers",
        title: "Timers & alarms",
        tool: "ui_view",
        roles: OWNER,
        desktop: { panel: ["compact", "regular"], dock: "right" },
        modes: ["full", "simple"],
      },
    ],
    commands: [{ title: "Start a timer", tool: "ui_create", field: "text" }],
    actions: ["ui_create", "ui_act"],
  },
};

/** Every tool a set's surfaces call, so the core binds (and signs) each of them. */
function calls(v, into = new Set()) {
  if (Array.isArray(v)) for (const x of v) calls(x, into);
  else if (v !== null && typeof v === "object") {
    if (typeof v.call === "string") into.add(v.call);
    for (const x of Object.values(v)) calls(x, into);
  }
  return into;
}

function runnable(name, drawn) {
  return (commit = EXAMPLE_COMMIT) => {
    const p = plugin(name);
    const m = withUi(p.manifest);
    const tools = new Set((m.tools ?? []).map((t) => t.name));
    const bound = new Set([...UI[name].actions, ...calls(drawn[name] ?? {})]);
    for (const t of bound) {
      if (!tools.has(t)) m.tools.push({ ...m.tools.find((x) => x.name === "ui_reorder"), name: t });
    }
    m.ui = { ...m.ui, ...UI[name], actions: [...bound], schema: "jarvis.view/1", canvas: [] };
    if (UI[name].glance === undefined) delete m.ui.glance;
    if (UI[name].fallback === undefined) delete m.ui.fallback;
    p.manifest = m;
    const ui = grantUiFor(m);
    p.grant = { ...p.grant, commit, ...(ui === undefined ? {} : { ui }) };
    return { ...p, commit };
  };
}

// ---- what each plugin draws, by set and surface ----

const act = (label, extra = {}) => ({ call: "ui_act", label, ...extra });
const item = (id, title, aisle) => ({
  type: "item",
  id,
  title,
  check: { checked: false, action: act(`Tick ${title}`, { optimistic: "check" }) },
  open: { open: "item", present: "sheet", params: { item: title } },
  _aisle: aisle,
});
// Fictional items, in the aisles the shopping plugin sorts by.
const ITEMS = [
  item("item-0001", "Lemons", "Fruit & veg"),
  item("item-0002", "Salmon fillets", "Meat & fish"),
  item("item-0003", "Oat milk", "Dairy & eggs"),
  item("item-0004", "Kitchen roll", "Other"),
];
const aisles = [...new Set(ITEMS.map((i) => i._aisle))];
const shoppingList = {
  schema: "jarvis.view/1",
  header: {
    title: "Shopping",
    subtitle: `${ITEMS.length} to get`,
    overflow: [
      { label: "Shop mode", icon: "cart", action: { open: "store", present: "page" } },
      { label: "Staples", mode: "full", action: { open: "staples", present: "page" } },
    ],
  },
  body: [
    ...aisles.map((a) => ({
      type: "section",
      title: a,
      sticky: true,
      children: [
        {
          type: "list",
          items: ITEMS.filter((i) => i._aisle === a).map(({ _aisle, ...i }) => i),
        },
      ],
    })),
    {
      type: "composer",
      label: "Add to the list",
      mic: true,
      preview_tool: "ui_preview",
      suggest: [],
      submit: { call: "ui_add", value_arg: "text" },
    },
  ],
};

const IDLE = {
  media: {
    tile: { schema: "jarvis.tile/1", title: "Music & books", icon: "music", line: "No speakers set up" },
    glance: { schema: "jarvis.tile/1", title: "Music & books", icon: "music", line: "No speakers set up" },
    player: {
      schema: "jarvis.view/1",
      header: { title: "Music & books" },
      body: [{ type: "empty", text: "No speakers are set up yet." }],
    },
  },
  shopping: {
    tile: {
      schema: "jarvis.tile/1",
      title: "Shopping",
      line: aisles.slice(0, 2).join(", "),
      badge: ITEMS.length,
      icon: "cart",
      accent: "green",
      open: "list",
    },
    list: shoppingList,
    item: coreJson("boards/shopping-item.view.json"),
    store: coreJson("boards/shopping-store.view.json"),
  },
  timers: {
    tile: {
      schema: "jarvis.tile/1",
      title: "Timers",
      icon: "timer",
      accent: "amber",
      line: "Nothing running",
    },
    glance: {
      schema: "jarvis.tile/1",
      title: "Timers",
      icon: "timer",
      accent: "amber",
      line: "Nothing running",
    },
    timers: {
      schema: "jarvis.view/1",
      header: { title: "Timers & alarms" },
      body: [
        { type: "empty", text: "No timers or alarms. Ask Jarvis, or start one below." },
        {
          type: "composer",
          label: "New timer or alarm",
          placeholder: "Pasta 10 min, or alarm 6:30 weekdays",
          mic: true,
          preview_tool: "ui_preview",
          suggest: ["5 min", "10 min", "30 min"].map((label) => ({
            label,
            action: { call: "ui_create" },
          })),
          submit: { call: "ui_create", value_arg: "text" },
        },
      ],
    },
  },
};

const BUSY = {
  media: {
    tile: coreJson("tiles/media.tile.json"),
    glance: coreJson("tiles/glance-media-volume.tile.json"),
    player: coreJson("boards/media-full.view.json"),
  },
  shopping: {
    tile: coreJson("tiles/shopping.tile.json"),
    list: coreJson("boards/shopping-full.view.json"),
    item: coreJson("boards/shopping-item.view.json"),
    store: coreJson("boards/shopping-store.view.json"),
  },
  timers: {
    tile: coreJson("tiles/timers.tile.json"),
    glance: coreJson("tiles/glance-timer.tile.json"),
    timers: coreJson("boards/timers.view.json"),
  },
};

const KEY = new Uint8Array(32);

/** The core's signing, then the fixed test reference in place of each real one. */
function signed(v, p) {
  const scope = { plugin: p, user: OWNER_ID, session: "fixture-session", expiresAt: 0 };
  const walk = (x) => {
    if (Array.isArray(x)) return x.map(walk);
    if (x === null || typeof x !== "object") return x;
    const o = Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return typeof o.ref === "string" ? { ...o, ref: TEST_REF } : o;
  };
  return walk(signActions(KEY, v, scope, "fixture-etag"));
}

/** The real commit never leaves the core: the fixtures carry the fictional one. */
function recommit(v) {
  return JSON.parse(JSON.stringify(v).replaceAll(EXAMPLE_COMMIT, FIXTURE_COMMIT));
}

async function serveSet(drawn) {
  const answer = (c) => {
    const surface = c.args.surface;
    const key = surface === "screen" ? c.args.screen : surface;
    const v = drawn[c.plugin]?.[key];
    return v === undefined ? err("error") : ok(structuredClone(v));
  };
  const s = setup(runnable("shopping", drawn), answer);
  const plugins = Object.fromEntries(["media", "shopping", "timers"].map((n) => [n, runnable(n, drawn)()]));
  s.state.routed = Object.values(plugins);
  const get = async (path, query = "") => {
    s.timer.advance(1000);
    const r = await s.get(path, as(OWNER_ID), query);
    if (r.json === null) throw new Error(`${path}: no JSON`);
    const body =
      typeof r.json.plugin === "string"
        ? signed(r.json, plugins[r.json.plugin])
        : {
            ...r.json,
            plugins: r.json.plugins.map((e) => ({
              ...e,
              commands: signed(e.commands, plugins[e.plugin]),
            })),
          };
    return { status: r.status, body: recommit(body) };
  };
  const files = {};
  files.catalog = await get("/ui/v1/catalog");
  for (const p of files.catalog.body.plugins) {
    const real = (u) => u.replace(FIXTURE_COMMIT, EXAMPLE_COMMIT);
    if (p.tile) files[`${p.plugin}.tile`] = await get(real(p.tile.url));
    if (p.glance) files[`${p.plugin}.glance`] = await get(real(p.glance.url));
    for (const sc of p.screens) {
      if (drawn[p.plugin]?.[sc.id] === undefined && sc.id !== "staples") continue;
      const query =
        sc.id === "item" ? "size=regular&params=%7B%22item%22%3A%22Oat%20milk%22%7D" : "size=regular";
      files[`${p.plugin}.${sc.id}`] = await get(real(sc.url), query);
    }
  }
  return files;
}

const sets = { idle: await serveSet(IDLE), busy: await serveSet(BUSY) };
for (const [name, files] of Object.entries(sets)) {
  for (const [key, f] of Object.entries(files)) {
    if (f.status !== 200) throw new Error(`${name}/${key}: HTTP ${f.status}`);
  }
}
const text = `${JSON.stringify({ _meta: { commit: FIXTURE_COMMIT, ref: TEST_REF }, ...sets }, null, 2)}\n`;
writeFileSync(join(out, "plugins.json"), text);
process.stdout.write(
  `wrote ${Object.keys(sets.idle).length} idle and ${Object.keys(sets.busy).length} busy answers\n`,
);
