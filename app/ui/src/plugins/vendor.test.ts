// @vitest-environment node
// The vendored renderer (vendor/jarvis-view/) is the core's, copied by the core's
// scripts/export-renderer.ts with a SOURCE file naming the core commit and a SHA-256 of the tree
// (the core's docs/design/desktop.md 4). This is the desktop's check that the copy has not been
// edited: the tree on disk must hash to what SOURCE says. To change it, export it again.

import { describe, expect, it } from "vitest";

const FILES = import.meta.glob("../../vendor/jarvis-view/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const ROOT = "../../vendor/jarvis-view/";

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The core's `treeHash`: sorted lines `<path>\0<sha256 of file>\n`, hashed once more. */
async function treeHash(files: [string, string][]): Promise<string> {
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const lines = await Promise.all(sorted.map(async ([p, body]) => `${p}\0${await sha256(body)}\n`));
  return sha256(lines.join(""));
}

describe("the vendored renderer", () => {
  const source = FILES[`${ROOT}SOURCE`] ?? "";
  const tree = Object.entries(FILES)
    .map(([p, body]): [string, string] => [p.slice(ROOT.length), body])
    .filter(([p]) => p !== "SOURCE");

  it("names the core commit and the tree's hash", () => {
    expect(source).toMatch(/^commit [0-9a-f]{40}$/m);
    expect(source).toMatch(/^tree-sha256 [0-9a-f]{64}$/m);
  });

  it("is exactly the tree SOURCE names, file for file", async () => {
    const named = /^tree-sha256 ([0-9a-f]{64})$/m.exec(source)?.[1];
    const count = Number(/^files (\d+)$/m.exec(source)?.[1]);
    expect(tree).toHaveLength(count);
    expect(await treeHash(tree)).toBe(named);
  });
});
