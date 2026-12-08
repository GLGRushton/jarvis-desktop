# CLAUDE.md

Rules for every session that builds in this repository.

## What this repository is

`jarvis-desktop` is "Jarvis Desk": the Windows desktop app for Jarvis. Everything it does goes
through Home Assistant as the signed-in person: voice and typed turns through Assist
(`assist_pipeline/run`, cards D-0 to D-5), and (from card D-6) the core's read-only JSON through
Home Assistant ingress. It never opens a direct connection to `jarvis-core`, holds no speech vendor
key, and runs no commands on the PC unless the owner approves card D-11.

The design is `docs/design/clients.md` section 7 in `GLGRushton/jarvis-core` (ADR 0032, rows R38
and R39), extended by the desktop architecture recommendation of 8 December 2026 (cards D-6 to
D-11, ADR 0032 amendment). Where this repository and that design disagree, say
so in the pull request; the decisions log here (`docs/decisions.md`) records what was chosen.

## This repository is public

It also hosts the installer feed the app updates from, and public repositories get free Actions
minutes, including Windows runners. So:

- **Nothing real in it.** No hostnames or addresses of the house, no names of people, no device
  names, no recordings of anyone's voice. The server address is typed in by the person at first run.
- **No secrets.** No tokens, certificates, private keys or passwords, in code, tests, fixtures or
  logs. Test tokens are fixed strings that say they are test values. The updater's private key
  lives only in the repository's Actions secrets.
- Logs carry states, ids, counts and timings, never a transcript or a reply.

## Layout

| Path | What |
|---|---|
| `crates/assist` | Home Assistant connection, auth, status, pipeline runs. No UI, no audio device. Tested on Linux against fake servers |
| `crates/audio` | Microphone capture to 16 kHz frames, and streamed MP3 playback. Device code is thin |
| `crates/wake` | Opt-in on-device wake word and the gate that keeps audio on the PC until it fires |
| `crates/core` | The core's read-only JSON and invalidation stream through Home Assistant ingress (D-6), with the offline cache. Tested against a fake ingress proxy |
| `app/src-tauri` | The Tauri 2 shell: tray, hotkey, window, audio devices, Credential Manager, updater |
| `app/ui` | The window. A plain page today; the designed React UI replaces it (card D-7) |
| `docs/spikes` | Spike results (D-0) |

## Commands

| Command | What it does |
|---|---|
| `cargo test -p jarvis-assist -p jarvis-audio -p jarvis-wake -p jarvis-core-client` | The logic tests; run anywhere |
| `cargo check -p jarvis-desk --target x86_64-pc-windows-gnu` | Type-checks the Windows-only code from Linux (needs `gcc-mingw-w64-x86-64`) |
| `cargo clippy --workspace --all-targets -- -D warnings` | Lint |
| `cargo fmt --all --check` | Format |

The Tauri shell builds on Windows (CI or the owner's PC). On Linux it type-checks with the WebKitGTK
development packages installed.

## Code

- Rust 2021, the toolchain in `rust-toolchain.toml`. No `unsafe` outside a `windows` module that
  says why. No `unwrap()` in non-test code.
- Expected failures are values. Every network call has a deadline.
- Time comes from a clock passed in where the logic depends on it, so tests use a fake clock and
  no sleeps.
- Dependencies are pinned in `Cargo.lock`, which is committed.
- Plain British English in documents and UI text.
