# Capture Buttons Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for implementation and a fresh independent agent for final review.

**Goal:** Make the three native capture actions the only idle dock and start explicitly requested voice capture without another tap.

**Architecture:** Preserve `CaptureShortcuts`, the existing text draft and the system recording coordinator. Add a one-shot foreground-entry policy to distinguish new recording intent from session inspection.

**Tech Stack:** SwiftUI, UIKit, App Intents; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-05-capture-buttons-design.md`

## Global Constraints

- Preserve original audio, owner-bound drafts and existing chosen shortcut order.
- Exactly three configurable dock actions; all actions remain in the workspace menu.
- Never automatically start from existing-session inspection or restart after interruption.
- Use shared iOS session, synthetic verification and separate release evidence.

## Review Focus

- Active recording, delayed preparation and duplicate route delivery must not create a second session.
- Background entry waits for active foreground; returning later does not restart.
- Old session links never start a new recorder.
- Close during microphone permission rejects late completion.
- Custom dock with no text keeps writing reachable from the menu; draft survives close/reopen.

### Task 1: Direct voice entry

- [x] Add policy tests to `apps/ios/Tests/SystemRecordingTests.swift`, observe failure, implement policy in `SystemRecordingCore.swift`.
- [x] Wire explicit-start inputs in `SystemRecordingViews.swift`, `LiveWorkspace.swift`, `SystemCaptureViews.swift`; retain inspection semantics and pending-start cancellation.
- [x] Run `apps/ios/test-system-capture.sh` through `dev-ios-session run`.

### Task 2: Capture presentation

- [x] Remove extra keyboard overlay from `LiveWorkspace.swift`.
- [x] Add the actual selectable-position preview in `NativeCaptureControls.swift`; preserve existing picker identifiers.
- [x] Refine `LiveCaptureSheet` in `LiveSheets.swift`; retain picker/import ownership and save semantics.
- [x] Add focused UI coverage for three actions, customization and draft close/reopen.

### Task 3: Verification and delivery

- [x] Run complete native host tests.
- [ ] Run Simulator build and focused UI acceptance after the existing pause and CI billing gates are resolved.
- [x] Get independent agent review and fix confirmed important issues.
- [x] Record exact evidence, commit and create PR linked to GET-396. Merge only when applicable current-head gates pass; close Linear only after acceptance.
