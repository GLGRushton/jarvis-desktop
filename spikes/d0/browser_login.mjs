// Plays the person's browser for the loopback sign-in test: opens the authorize URL that
// `d0-spike signin` printed, fills Home Assistant's own login page and lets it redirect to the
// loopback listener. Needs Playwright and a Chrome; the credentials come from the environment.
//
//   D0_USERNAME=... D0_PASSWORD=... node browser_login.mjs "<authorize url>"
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");

const url = process.argv[2];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-proxy-server"],
});
const page = await browser.newPage();
page.on("framenavigated", (f) => {
  if (f === page.mainFrame()) console.log("navigated:", new URL(f.url()).origin + new URL(f.url()).pathname);
});
await page.goto(url);
await page.locator('input[name="username"]').fill(process.env.D0_USERNAME);
await page.locator('input[name="password"]').fill(process.env.D0_PASSWORD);
await page.locator('input[name="password"]').press("Enter");
try {
  const start = new URL(url).origin;
  await page.waitForURL((u) => u.origin !== start, { timeout: 15000 });
  console.log("landed on:", page.url().replace(/code=[^&]+/, "code=<redacted>"), "body:", await page.locator("body").innerText());
} catch (e) {
  console.log("no redirect; page says:", (await page.locator("body").innerText()).slice(0, 400));
}
await browser.close();
