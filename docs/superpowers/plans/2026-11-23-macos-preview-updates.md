# Mac preview updates

The installed Macs already have download relocation, verified-account restoration, an offline desk and an app-only uninstall path. Build 10 was installed twice by hand. There is no update client, stable download source or login item.

## Design

Use a native app-menu command and Sparkle’s standard update, progress, release notes and error dialogs. About shows the installed version and build. A first signed installer adds the update client to pre-Sparkle installations. Subsequent bundles use the same identifier, Team ID and account namespace. Updates are initiated by the user. Before restarting, flush the current draft and check for active local work. If the desk cannot be prepared, the downloaded update can be installed later from the menu.

Use a private HTTPS appcast for the existing preview Macs. Require a signed feed, EdDSA archive verification before extraction, strict Developer ID signing and Apple notarization. Keep an immutable stapled archive for each build, publish its download and release notes before switching the appcast, and use a higher build to roll forward if a release must be rolled back. A simple download page points to the verified archive, identifies Apple silicon and macOS 14 or later, and explains the first install. Existing builds with no updater use the same signed installer and retained configuration path.

Open at Login uses macOS Login Items and is off until registered explicitly. If macOS requires approval, use its settings page and report the OS state. Updates, reinstall and opt-in startup do not change account or model permissions.

## Delivery

1. Build and test optional updater packaging with a pinned Sparkle release. Keep the repo’s ordinary offline development bundle buildable without release keys or Sparkle.
2. Add the native update entry, version/build display, restart preparation and Open at Login. Test the preparation policy and reject malformed update configuration.
3. Produce the notarized archive and signed appcast with separate release credentials. Test the generated feed and exact archive metadata before activation.
4. Exercise the updater on a synthetic native desk, check current/unreachable and invalid release behavior, verify manual bootstrap and real update on the two preview Macs and record the results.

## Design audit

| macOS journey | Current state |
| --- | --- |
| Finder install, relocation, interrupted copy and duplicate app | Implemented in build, release and native relocation code. |
| First open, replay, welcome back and reduced motion | Implemented in the Mac theatre and moving-day state. Verify assistive behavior separately. |
| App-only uninstall, retain desk and scoped reset | Implemented. Keep the export, ownership, active-work and revocation gates. |
| Start fresh and reconnect device-local grants | Existing account/device and Mac local Agent settings provide the recovery paths. A dedicated guided reconciliation sheet after clean reset is unresolved. It needs product decisions about which grants to surface. |
| Mac download, release notes, updates and launch at login | Missing. Included in this implementation. |
| Intel, hardware matrix and physical accessibility | The current payload is Apple silicon. Intel runtime compatibility, physical VoiceOver and a full clean-machine acceptance matrix remain separate verification items. |
