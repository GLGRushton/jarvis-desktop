// Collect the release assets for one Jarvis Desk version and write the updater feed.
//
//   node scripts/release-assets.mjs <version> <nsis-bundle-dir> <out-dir> <repo> <tag>
//
// Finds the NSIS "-setup.exe" and its ".sig" in the bundle directory, copies them to the out
// directory under a name without spaces (GitHub would rename the asset otherwise, and the feed's
// URL must match), and writes desk-latest.json in Tauri's static updater format. The feed is named
// desk-latest.json, never latest.json: the earlier desktop app reads latest.json from the same
// release feed and must not pick this app up.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [version, bundleDir, outDir, repo, tag] = process.argv.slice(2);
if (!version || !bundleDir || !outDir || !repo || !tag) {
  console.error("usage: release-assets.mjs <version> <nsis-bundle-dir> <out-dir> <repo> <tag>");
  process.exit(2);
}

const setups = readdirSync(bundleDir).filter(
  (name) => name.endsWith("-setup.exe") && name.includes(`_${version}_`),
);
if (setups.length !== 1) {
  console.error(`expected one ${version} -setup.exe in ${bundleDir}, found ${setups.length}`);
  process.exit(1);
}
const setup = join(bundleDir, setups[0]);
const signature = readFileSync(`${setup}.sig`, "utf8").trim();
if (!signature) {
  console.error(`${setup}.sig is empty`);
  process.exit(1);
}

const asset = `JarvisDesk_${version}_x64-setup.exe`;
mkdirSync(outDir, { recursive: true });
copyFileSync(setup, join(outDir, asset));
writeFileSync(join(outDir, `${asset}.sig`), `${signature}\n`);

const feed = {
  version,
  notes: process.env.RELEASE_NOTES || `Jarvis Desk ${version}`,
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/${repo}/releases/download/${tag}/${asset}`,
    },
  },
};
writeFileSync(join(outDir, "desk-latest.json"), `${JSON.stringify(feed, null, 2)}\n`);
console.log(`wrote ${asset}, ${asset}.sig and desk-latest.json to ${outDir}`);
