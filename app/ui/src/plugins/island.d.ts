// The React side's view of the Preact islands (decision D101): Vite resolves `jarvis-island` to
// preact/island.tsx, TypeScript to this file, so the React project never type-checks Preact JSX.
// preact/island.tsx checks its export against the same IslandApi.

import type { IslandApi } from "./island-api";

export declare const island: IslandApi;
