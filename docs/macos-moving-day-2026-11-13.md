# Mac moving day — implementation and delivery

Date: November 13, 2026. This record distinguishes source checks, real native UI evidence and Apple distribution acceptance.

## Installed behavior

Tormie keeps its existing bundle identity, account Keychain namespace and Application Support location. Node 22.22.0 and Three.js 0.187.0 are bundled locally. Optional Pi, Codex and Claude executables are discovered on the user's Mac; the basic desk does not require their installation.

The first launch opens a finite Three.js paper room and continues automatically to sign-in or the verified desk. No introductory step saves a note, sends a model request or grants a tool permission. Help can replay the room. Reduced motion, unavailable WebGL and lost graphics contexts retain the usable desk. Graphics resources are released on dismissal.

A signed download can relocate into an approved Applications directory. It checks bundle identity, Developer ID team, version and running applications again after staging. The installed process recognizes only its signed source installer's handoff PID. A failed launch restores the previous bundle; a successful handoff removes the verified temporary backup. Earlier ad-hoc previews require deliberate preparation before Finder replacement so their bundled local runtime overrides survive outside the app.

The Finder image contains the native draggable app and a real Applications alias. Its locally rendered static paper room does not imitate native copy progress. The window allows space for native Finder chrome so its instructions remain visible when the user's status/path bars are enabled. Global Finder preferences are retained.

## Uninstall and return

Help → Prepare for Reinstall defaults to retaining the desk. The explicit “Uninstall app, keep desk” action saves the current unsent draft, stops owned work on exit and launches a separate helper. The helper waits for the app and its owned runtime, then moves only that installed app bundle to the recoverable system Trash. It leaves account records, Application Support data, Keychain sessions and global Agent installations in place.

The advanced local reset requires a signed-in, verified workspace, an exact-byte archive outside the live workspace, acknowledged remote work receipts, no uncertain tool effects and online device/session revocation. It includes opaque regular files and interrupted saves. Unsupported primary store formats, filesystem links, special files, changed originals or unverified exports block removal. It clears only the current workspace's local MCP vault IDs and account session. Account connections/Skills, other accounts and user-selected external folders remain. “Clear this Mac” quits the current app and retains the installed application.

The native lifecycle credential is removed from the runtime's inherited environment before optional Agent discovery or child execution. Lifecycle requests also retain current workspace/generation checks. Store writes use exclusive unique temporary files, flush them before rename and reject externally changed originals.

## Verification

- Native production build and Swift installation policy, custom-root migration, handoff and destination-race checks passed.
- The final Mac suite passed 722/722 tests.
- The root suite passed 1,334 tests, skipped one optional private-overlay check and had three browser timeouts. The two affected browser files passed their independent 20-test rerun. These results are reported separately; the full root run was not wholly green.
- `npm run check` passed before the final delivery-document update; it is rerun for final delivery.
- Real bundled-runtime/browser proof used synthetic content, no external runtime PATH, actual local Three.js and zero model runs.
- Real AppKit/WKWebView on this Mac covered intro autoplay to sign-in, isolated synthetic sign-in, explicit first-note saving, native export cancellation/success, native destructive-confirmation cancellation, app-only uninstall through the helper, native Finder Trash verification and reinstall restoring the same synthetic account, original and unsent draft without replaying the intro.
- Real mounted Finder image layout was inspected at 2×. Existing app/runtime metadata and local originals were backed up outside Git before preparation. Earlier local runtime settings were migrated and verified without changing the existing app bundle.

No iOS or physical-iPhone acceptance is claimed by this Mac installation work. Remote service deployment and the earlier unified-capabilities rollout retain their separate delivery records.

## Apple acceptance

Developer ID signing and strict nested-code verification passed. The final app archive is submitted to Apple with an artifact-hash-bound resumable receipt. Notarization, stapling, Gatekeeper acceptance and replacement of the owner's installed app remain pending until the actual Accepted receipt is returned. Earlier candidate receipts are not acceptance for the final artifact.

The public release pipeline records an accepted receipt for both app archive and final DMG, staples both and checks them with the system distribution policy before writing `RELEASE.json`. It retries timestamp signing failures without weakening verification or treating an in-progress submission as success.
