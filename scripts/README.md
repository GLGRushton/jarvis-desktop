# Scripts

| Script | What |
|---|---|
| `make-icon.mjs` | Draws the arc-reactor icon source (`app/src-tauri/icons/icon-source.png`), carried over from the earlier desktop app. Then `cargo tauri icon app/src-tauri/icons/icon-source.png -o app/src-tauri/icons` makes the icon set |
| `release-assets.mjs` | Used by `release.yml`: copies the installer and its `.sig` under a name without spaces and writes `desk-latest.json` |

## One-time setup: the updater key

The app only installs updates signed with the key whose public half is in
`app/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Until that holds a real key it reads
`REPLACE_WITH_PUBKEY`, and `release.yml` refuses to publish.

1. `cargo tauri signer generate -w desk-updater.key` (on your own machine, outside the repository).
2. Put the contents of `desk-updater.key.pub` in `plugins.updater.pubkey` and commit that.
3. Add repository Actions secrets `TAURI_SIGNING_PRIVATE_KEY` (the contents of `desk-updater.key`)
   and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (its password, or empty).
4. Keep the private key somewhere safe and off this repository. Losing it means installed copies
   can no longer update; a new key means everyone reinstalls once.

## Testing "installs and updates itself"

This is card D-1's acceptance test. It needs a Windows PC and two releases.

1. **Release vN.** Check `version` in `app/src-tauri/Cargo.toml` (say `0.1.0`), merge to `main`,
   then `git tag desk-v0.1.0 && git push origin desk-v0.1.0`. Wait for the `release` workflow.
   The release must hold `JarvisDesk_0.1.0_x64-setup.exe`, its `.sig` and `desk-latest.json`, and
   be marked **Latest**.
2. **Install vN.** Download the installer from the release, run it (SmartScreen: More info, Run
   anyway). Jarvis Desk opens; the footer shows `v0.1.0`. Close the window: it hides to the tray.
3. **Release vN+1.** Bump `version` to `0.1.1`, merge, tag `desk-v0.1.1`, push the tag, wait for
   the workflow. Check that
   `https://github.com/GLGRushton/jarvis-desktop/releases/latest/download/desk-latest.json`
   now says `0.1.1`.
4. **The app finds it.** In the tray menu choose **Check for updates** (or quit and start the app
   again: it checks on start). The window says "Version 0.1.1 is ready." Choose
   **Install and restart**. The installer runs without questions, the app restarts and the footer
   shows `v0.1.1`.
5. **Clean up** if the test versions should not stay: delete the two releases and tags, or keep
   them as the first real versions.

If step 4 says "Update check failed", the message names the cause: a signature error means the
pubkey in the installed build does not match the secret; a 404 means the newest release is not the
Latest one or lacks `desk-latest.json`.

Note that `releases/latest` is shared with the earlier desktop app's releases (`desktop-v*`). Once a
`desk-v*` release is Latest, the earlier app's `latest.json` is no longer found there, so it stops
offering updates; that is intended. Do not publish another `desktop-v*` release as Latest after
that, or Jarvis Desk will stop finding its feed until the next `desk-v*` release.
