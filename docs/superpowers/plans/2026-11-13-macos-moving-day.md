# Mac moving day implementation plan

> **For agentic workers:** Use superpowers:executing-plans inline. One fresh branch review at the end.

**Goal:** Ship a self-contained Mac app/DMG with automatic safe install continuation, one-time Three.js paper theatre, useful first capture, and data-preserving uninstall/reinstall preparation; sign/notarize and test locally.

**Architecture:** Keep AppKit/WKWebView and the existing Node service, account store, bundle ID and Keychain namespace. Add a narrow native installer/lifecycle boundary, a local packaged Three.js scene, and workspace-scoped lifecycle APIs. Finder owns drag-copy. Boot/session restoration and safe visual steps continue automatically; permission, sign-in, model sends and destructive choices remain explicit.

**Tech Stack:** Swift/AppKit, Node 22, browser ES modules, locally bundled Three.js, hdiutil/Finder, Apple Developer ID/notarytool.

**Spec:** ../specs/2026-11-13-macos-moving-day-design.md, updated by the owner's approval for Three.js and fewer clicks.

## Global constraints

- Keep com.cubxxw.tormie.pi-prototype, existing Application Support folder and session service.
- No private test data/screenshots; no cloud account deletion or global CLI modification.
- Basic notes must run without external Node/Pi/Codex/Claude.
- Scene autoplay cannot auto-save, auto-send, grant tools or erase data.
- Offline/reset/export labels follow real receipts.
- Only actual Developer ID + notarization acceptance counts as signed public distribution.

## Review focus

- Existing user data and Keychain access survive an app-only replacement.
- Unsynced originals, local-only Agent results, drafts and unknown files never vanish during reset.
- Stale account/generation and an interrupted export cannot admit deletion or leak data.
- Automatic relocation cannot replace another product or a running app.
- No WebGL, Reduce Motion, offline boot and missing Agent executables preserve access to notes.

## Task 1 — standalone bundle and transactional native relocation

Files: build.sh, package-runtime.mjs, InstallationLifecycle.swift, TormieMac.swift, tests/InstallationLifecycleTests.swift, tests/package-runtime.test.mjs.
- [x] Write failing runtime and install-policy tests; observe red.
- [x] Package validated self-contained Node; resolve optional Agent binaries at runtime; preserve data/env compatibility.
- [x] Implement guarded location/copy/replace/launch with no helper/profile writes before relocation and no unrelated process termination.
- [x] Run targeted tests and native build.

## Task 2 — actual Three.js first-open theatre

Files: web/moving-day.mjs/.css, web/paper-theatre.mjs, onboarding-state.mjs, package-scenes.mjs, web/app.mjs, server.mjs, tests/moving-day*.test.mjs.
- [x] Write failing state-policy tests for existing desk, new desk, skipped intro, autoplay and restoration.
- [x] Package pinned Three.js and original brand art locally; fold a lit 3D box, paper note, path and room props with shadows; finite render loop, interruption, reduced motion and context-loss fallback.
- [x] Integrate one-time automatic scene → actual sign-in/sample/workspace, first-note hint, explicit save and existing source-linked conversation.
- [x] Test UI interactions, WebGL fallback and stale state.

## Task 3 — safe lifecycle inventory/export/reinstall

Files: lifecycle.mjs, native lifecycle bridge, web/moving-day-settings.mjs, server.mjs, tests/lifecycle*.test.mjs.
- [x] Write failing owned-path, symlink, manifest, stale-export, pending-work and account-boundary tests.
- [x] Implement actual inventory and verified native chosen-folder export of every app-owned local item; preserve originals, receipts and configuration.
- [x] Implement preserve-first preparation and native Quit & reveal. Clean reset must remain blocked until all supported local data and remote authority/work receipts are safely acknowledged; never invent completion.
- [x] Test cancelled/failed export, offline preserve, unknown category, and fresh/kept return.

## Task 4 — DMG and signing/notarization

Files: scripts/release/macos.py, macOS entitlements, DMG background generator and packaging tests.
- [x] Test release validation, safe file set and no absolute runtime/data paths.
- [x] Build native Finder DMG with Applications alias and branded static paper-theatre background; preserve native drag-copy.
- [x] Sign nested executables inside-out with hardened runtime; submit, retrieve actual notary status/log, staple, assess.
- [x] Perform mounted-image, install/replace/relaunch, no-external-runtime, existing-state-preservation and synthetic local UI tests.

## Task 5 — verification and delivery

- [x] npm run check and npm test; full Mac Node suite and native policy tests/build.
- [x] Real Mac WKWebView scene and DMG Finder visual/interaction evidence, synthetic identity.
- [x] One fresh review of the complete branch, fix material findings and rerun affected checks.
- [x] Record exact executed/blocked signing, notarization and physical-machine checks; deliver app/DMG and update local app only after safe copy/backup.

Acceptance is recorded in [the delivery record](../../macos-moving-day-2026-11-13.md). The root full test run had three browser timeouts; the affected files passed their independent rerun, reported separately from the all-green Mac suite.
