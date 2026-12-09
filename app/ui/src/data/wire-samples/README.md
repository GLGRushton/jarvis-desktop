# Wire samples

`core.json` holds answers that jarvis-core's own JSON builders (`src/viewer/json/*.ts`) produced
from the core's invented test house (`src/viewer/json/fixtures.ts`, `fixtures-upgrade.ts`), at core
commit b1337ff (9 Dec 2026). `home` and `memory` are written by hand from the core's `HomeJson` and
`memoryJson` types, because the test house leaves those modules out. Nothing here is real.

`wire.test.ts` checks the fixture house (`../fixtures.ts`) and the window's readers against these,
so the window is never built against shapes the core does not send. When the core changes a route,
produce the samples again from its builders and commit them with the change that follows.

`health_running` is the builder's `health` sample with the parts the test house leaves null
(exposure, startup audit, disk, signals) filled in the shape a running box sends them, with
invented numbers.
