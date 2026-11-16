# Mac mini acceptance, November 14, 2026

Status: local acceptance completed, with the live Web and distribution limits below. Hosted CI and Linear tracking are separate evidence states.

## Source and scope

The checkout was synchronized with `main` at `7ee63bac`. All 43 locally unique branch heads were preserved in remote branch `codex/mac-mini-local-history-20261114`, commit `19b79dd2`. That archival commit deliberately keeps the current main tree; it is a recovery reference, not a claim that every historical proposal became a product feature. Concurrent sharing work remained isolated from this acceptance branch.

The installed Mac app exposed a real packaging defect: Settings remained at “Opening…” because `account-settings.mjs` and `account-settings-view.mjs` import `account-privacy.mjs`, which the app build omitted. The installed helper returned 404 for that module. The fixed build includes it, returns 200, opens Settings, and supports real sign-out and email/password sign-in. A regression check validates the shared browser module dependency closure in the Mac packaging plan; it failed before the fix and passed afterward.

Two test portability corrections accompany the package fix. Audio tests honor the existing `TORMIE_FFMPEG_PATH` setting. The CLI fixture captures the canonical runtime directory while that directory still exists, so a short external-volume symlink does not cause a false isolation failure. The test continues to require a runtime directory separate from the user's workspace.

## Verification

| Check | Result |
| --- | --- |
| Repository syntax, TypeScript, resource and document checks | Passed |
| Service, Web, CLI and MCP suite | 1,368 passed, 0 failed, 1 conditional skip |
| Complete macOS suite, including packaging regression | 724 passed, 0 failed, 0 skipped |
| Website suite and production build | 32 passed; build passed |
| Frozen proposal contracts | 5 passed |
| CI and release tooling checks | Passed |
| iOS host, privacy and endpoint suites | Passed; endpoint suite includes 18 isolated cases |
| Watch host tests and SDK type checks | Passed |
| Full iOS Simulator app, Widget and Share build | Passed |
| Dedicated iOS QA account | Real password sign-in, observed account identity, Mac-note synchronization and warm-session reuse passed |

The single repository skip is the optional exact owner-private resident source overlay, which is unavailable on this worker. The eight audio cases previously skipped by fixed-path detection actually ran with the configured local FFmpeg. Earlier runs failed because of an unavailable fixed FFmpeg path, macOS Unix socket length limits, and a symlink-sensitive CLI assertion. One intermediate WebKit menu run also reported an access-control console error; the final complete Mac run passed. These earlier results are retained in local evidence and are not counted as first-pass successes.

## Installed Mac flow

A self-contained arm64 app was built, verified with strict nested-code signature checks and installed into the user's Applications directory. It was run with a separate test desk. The dedicated assistant account was verified against the selected production service and again through the native app; its fresh-production identity was not rebound to the old QA namespace. No owner-private records were used.

Observed native actions included real email/password sign-in, exact original capture, explicit edit to version two, search, synchronization to the dedicated iOS app, Settings, sign-out, second real sign-in, a 420 by 340 quick-note window and expansion. Quit, app removal/reinstallation and relaunch preserved the canonical account and saved record. An unsent synthetic draft also survived relaunch. Test data and credentials are excluded from this document and Git; detailed local receipts remain private.

## Remaining boundaries

The public Web login UI loaded, but repeated browser POST requests timed out. Direct real-service email/password authentication and session readback, including the Web client mode, succeeded. The browser failure remains unresolved; local browser suites and native acceptance do not substitute for a successful public Web login.

This machine has no Developer ID signing identity. The installed test build is ad-hoc signed. This run does not establish a fresh notarized download, Gatekeeper quarantine acceptance, TestFlight delivery, physical-device acceptance or production deployment.

Linear issue creation was attempted through the connected tool, which reported that `linear.save_issue` is unavailable to the model. No issue or completed Linear state is claimed. Hosted Actions are not reported as passing; the existing zero-spend constraint and repository merge gates remain in force.
