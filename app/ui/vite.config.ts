/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, transformWithOxc } from "vite";

// Two JSX runtimes, one bundle (decision D101). The window is React 19; the plugin screens are
// drawn by the core's view renderer, vendored unchanged in vendor/jarvis-view/ (Preact, as the
// core's own pages are). Files in these folders are Preact "islands": their JSX is compiled for
// Preact here, before Vite's own transform, and React never sees them. The React side reaches
// them only through the `jarvis-island` module (src/plugins/island.d.ts states its shape).
const PREACT_FILES = /[\\/](vendor[\\/]jarvis-view|src[\\/]plugins[\\/]preact)[\\/][^?]*\.tsx(\?.*)?$/;

function preactIslands(): Plugin {
  return {
    name: "jarvis-preact-islands",
    enforce: "pre",
    async transform(code, id) {
      if (!PREACT_FILES.test(id)) return null;
      const file = id.split("?")[0] ?? id;
      const out = await transformWithOxc(code, file, {
        lang: "tsx",
        jsx: { runtime: "automatic", importSource: "preact" },
      });
      return { code: out.code, map: out.map ?? null };
    },
  };
}

// The window runs under a strict CSP (default-src 'self'; script-src 'self'; style-src 'self'),
// so nothing may be inlined: no data: fonts, no inline module preload script.
export default defineConfig({
  base: "./",
  plugins: [preactIslands(), react({ exclude: [/[\\/]node_modules[\\/]/, PREACT_FILES] })],
  oxc: { exclude: [PREACT_FILES] },
  resolve: {
    alias: {
      "jarvis-island": "/src/plugins/preact/island.tsx",
    },
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The vendored renderer's stylesheets are read whole by vendor.test.ts (`?raw`).
    css: { include: [/[\\/]vendor[\\/]jarvis-view[\\/]/] },
  },
});
