# Jarvis Desk

A small Windows tray app that is a client of Home Assistant's **Assist**. Press a hotkey from any
window, speak or type, and the Jarvis pipeline in your own Home Assistant answers. It signs in as
you, with your own Home Assistant login; it holds no speech service keys and runs nothing on the PC
for Jarvis.

This repository is public. It holds the source and the release feed the app updates itself from.
Nothing in it points at anyone's home: the server address is typed in at first run.

## Status

Card D-1, the shell: tray icon, single instance, start with Windows, the global hotkey
(Ctrl+Alt+J, only shown in the window for now), the window and the signed updater. The Home
Assistant connection, push-to-talk and the wake word are the next cards and are not in yet.

## Install

1. Open the [latest release](https://github.com/GLGRushton/jarvis-desktop/releases/latest) and
   download `JarvisDesk_<version>_x64-setup.exe`.
2. Run it. It installs for the current user; no administrator rights are needed.
3. The installer is not code-signed, so Windows SmartScreen may say "Windows protected your PC".
   Choose **More info**, then **Run anyway**.

Jarvis Desk installs beside the earlier "Jarvis" desktop app without touching it; uninstall that
one from Windows Settings when you no longer want it.

## First run

- The window opens with a status line, a reply area and a text box. Closing the window hides it to
  the tray; **Quit** is in the tray menu.
- Once the connection card is in, you will be asked for your Home Assistant address (for example the address you use in a browser
  at home) and to sign in. Nothing about your server is stored in this repository or the installer.
- **Start with Windows** in the tray menu is off until you tick it. When Windows starts the app at
  sign-in it stays in the tray.
- Starting the app a second time brings the open window forward instead.

## Updates

On start the app checks quietly for a new version and offers **Install and restart** in the window
when there is one. **Check for updates** in the tray checks on demand. Updates are verified against
the public key built into the app before they install.

The feed is `desk-latest.json` on the latest release, not `latest.json`, which the earlier app
reads; the two never pick up each other's builds.

## Building

| Command | What it does |
|---|---|
| `cargo test -p jarvis-assist -p jarvis-wake` | Logic tests; run anywhere |
| `cargo clippy --workspace --all-targets -- -D warnings` | Lint (Linux needs the WebKitGTK dev packages for the shell) |
| `cd app/src-tauri && cargo tauri build --bundles nsis` | The Windows installer (on Windows, with tauri-cli 2.13) |

CI (`.github/workflows/ci.yml`) runs the checks on Linux and builds the unsigned installer on
Windows for every pull request. `.github/workflows/release.yml` publishes a release when a
`desk-v<version>` tag is pushed. `scripts/README.md` describes how to test self-update.
