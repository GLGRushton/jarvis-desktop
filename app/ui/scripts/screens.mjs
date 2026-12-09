// Screenshots of every page and surface against the fixture shell, for design review.
// Usage: pnpm build && pnpm screens [out-dir]. Needs Playwright's Chromium on the machine; it is not
// a dependency of the app (CI does not run this).
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const out = process.argv[2] ?? "screens";
mkdirSync(out, { recursive: true });
const PORT = 4173;
const BASE = `http://localhost:${PORT}/`;

const MAIN = process.env.SCREENS_WIDE ? { width: 1440, height: 900 } : { width: 1280, height: 800 };
const PAGES = [
  "home",
  "approvals",
  "conversations",
  "activity",
  "jarvis",
  "jarvis/skills",
  "jarvis/memory",
  "house",
  "things",
  "settings",
];

/** [file name, query, hash, viewport] */
const shots = [];
for (const p of PAGES) shots.push([`full-${p.replace("/", "-")}`, "", `/${p}`, MAIN]);
for (const s of ["voice", "keys", "appearance", "updates", "about"])
  shots.push([`full-settings-${s}`, "", `/settings/${s}`, MAIN]);
shots.push(["full-approvals-detail", "", "/approvals/apr_01KCJ8F7", MAIN]);
shots.push(["full-activity-story", "", "/activity", MAIN]);
shots.push(["full-things-drawer", "", "/things/shopping", MAIN]); // the shopping screen, docked
shots.push(["full-home-muted", "muted=1", "/home", MAIN]);
for (const p of ["home", "settings"]) shots.push([`simple-${p}`, "who=member", `/${p}`, MAIN]);
shots.push(["simple-home-listening", "who=member&voice=listening", "/home", MAIN]);
for (const v of ["listening", "thinking", "speaking"])
  shots.push([`full-home-${v}`, `voice=${v}`, "/home", MAIN]);
for (const s of ["signed_out", "unreachable", "certificate_refused", "not_set_up"])
  shots.push([`state-${s}`, `status=${s}`, "/home", MAIN]);
shots.push(["state-safe-mode", "safe=1", "/home", MAIN]);
shots.push(["state-update-available", "update=available", "/home", MAIN]);
shots.push(["state-updating", "update=installing", "/home", MAIN]);
shots.push(["state-stale", "stale=1", "/approvals", MAIN]);
shots.push(["state-core-unavailable", "core=core_unavailable", "/house", MAIN]);
shots.push(["state-not-allowed", "core=not_allowed", "/activity", MAIN]);
shots.push(["light-home", "theme=light", "/home", MAIN]);
shots.push(["light-approvals", "theme=light", "/approvals", MAIN]);
shots.push(["light-simple-home", "theme=light&who=member", "/home", MAIN]);
shots.push(["narrow-home", "", "/home", { width: 960, height: 640 }]);
// Plugin tiles and docked screens (D-8): the fixture shell's plugins answer as the core's builders do.
for (const p of ["media", "timers"]) shots.push([`full-things-${p}`, "", `/things/${p}`, MAIN]);
shots.push(["full-things-shopping-item", "", "/things/shopping", MAIN]);
shots.push(["full-home-plugins-busy", "plugins=busy", "/home", MAIN]);
shots.push(["full-things-plugins-busy", "plugins=busy", "/things", MAIN]);
shots.push(["full-things-plugins-none", "plugins=none", "/things", MAIN]);
shots.push(["full-things-plugins-broken", "plugins=broken", "/things", MAIN]);
shots.push(["narrow-activity", "", "/activity", { width: 960, height: 640 }]);

const PILL = { width: 380, height: 96 };
shots.push(["pill-idle", "held=0", "/pill", PILL]);
for (const v of ["listening", "thinking", "speaking"]) shots.push([`pill-${v}`, `voice=${v}`, "/pill", PILL]);
shots.push(["pill-held", "", "/pill", PILL]);
shots.push(["summon", "", "/summon", { width: 680, height: 420 }]);
shots.push(["flyout", "", "/flyout", { width: 360, height: 480 }]);
shots.push(["flyout-member", "who=member", "/flyout", { width: 360, height: 480 }]);

const vite = join(import.meta.dirname, "..", "node_modules", "vite", "bin", "vite.js");
const server = spawn(process.execPath, [vite, "preview", "--port", String(PORT), "--strictPort"], {
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve, reject) => {
  server.stdout.on("data", (d) => String(d).includes(String(PORT)) && resolve());
  server.on("exit", (code) => reject(new Error(`vite preview exited ${code}`)));
});

const browser = await chromium.launch();
const failures = [];
try {
  for (const [name, query, hash, viewport] of shots) {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    page.on("pageerror", (e) => failures.push(`${name}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && failures.push(`${name}: ${m.text()}`));
    await page.goto(`${BASE}${query ? `?${query}` : ""}#${hash}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(name.includes("speaking") ? 1600 : 700);
    if (name === "summon") await page.keyboard.type("bud");
    if (name === "summon") await page.waitForTimeout(200);
    if (name === "full-activity-story") {
      await page.locator(".line-row").first().click();
      await page.waitForTimeout(400);
    }
    if (name === "full-things-shopping-item") {
      await page.locator(".plugin-dock .jv-item-tap").first().click();
      await page.waitForTimeout(400);
    }
    await page.screenshot({ path: join(out, `${name}.png`) });
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`${shots.length} screenshots in ${out}`);
if (failures.length) console.error(failures.join("\n"));
process.exit(failures.length ? 1 : 0);
