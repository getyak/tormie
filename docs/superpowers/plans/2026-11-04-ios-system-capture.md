# iOS System Capture Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task by task in this isolated worktree. Independent whole-change review is required.

**Goal:** Implement durable system capture, Share extension, recording Live Activities and private local reminders.

**Architecture:** A small credential-free App Group journal accepts originals under a revocable account generation. The main app owns authenticated delivery and contextual routing; widgets, controls and sharing use the same action contract. Recording and reminders have separate lifecycle coordinators.

**Tech Stack:** Existing SwiftUI/iOS 26, App Intents, WidgetKit, ActivityKit, UserNotifications, Foundation files; existing Node shared API, unchanged.

**Spec:** [accepted design](../specs/2026-11-04-ios-system-capture-design.md). The owner's November 4 request authorizes implementation; newer GET-376 instructions supersede routine creation Undo and device-only caption recommendations.

## Global Constraints

- English-first product copy; retain iOS 26.0; no new runtime dependencies.
- System capture saves originals only, without model/ASR dispatch or inherited AI preferences.
- Original files, supplied text/URL, edits and later interpretations remain distinguishable.
- Device authentication and workspace ownership are separate requirements; logout revokes extension access before network work.
- Never overwrite a mounted unsaved composer; do not use private accounts or records for acceptance.
- Routine creation has no Undo delay under newer GET-376 requirements. Preserve existing unrelated main-branch behavior until that voice work integrates.
- No APNs, private Spotlight indexing, Watch app, camera extension, DNS or provider setup in these initial four delivery slices.
- Preserve the incident pause; only lightweight source/host checks while it remains active. No local full native build/Simulator acceptance bypass.

## Review Focus

- Account switch during provider-file loading or save: reject stale generation and retain recoverable originals.
- Killed extension / lost server acknowledgement: stable IDs, durable journal, per-asset checkpoints and frozen request replay.
- Cold system launch with an unsaved draft: queue intentional route without replacing text or conversation state.
- Audio interruption / invalid Live Activity: stop and retain a draft, never claim continued recording or silently resume.
- Reminder actions after logout/edit/delete: authenticated exact-owner/version routing and idempotent local completion.

## Task 1 — GET-380: system capture foundation

**Files:** `SystemCaptureCore.swift`, `SystemCaptureBridge.swift`, `SystemCaptureIntents.swift`, `SystemCaptureViews.swift`, `Extensions/Widgets/*`, app entry, workspace, project/build files, host tests.

**Interfaces:** `SystemCaptureJournal` persists credential-free `SystemCaptureAccount`, generation-bound `SystemCaptureReceipt` and queued routes. `SystemCaptureBridge` binds `WorkspaceStore`, drains receipts with stable original IDs and publishes routes. `OpenCaptureIntent` routes a fixed `SystemCaptureMode`; `CaptureTextIntent` returns only after durable readback.

- [ ] Write real filesystem tests for owner changes, retry identity, blank/oversize input, frozen replay and route allowlisting; run the focused native host check through `dev-ios-session`.
- [ ] Implement journal locking/atomic staging and app delivery with per-asset checkpoints and no AI calls; test fresh process readback and lost-ack replay.
- [ ] Add authenticated App Shortcuts, widgets, controls, Home Screen quick actions and a separate quick editor/settings section. Protect existing drafts and OAuth callbacks.
- [ ] Add embedded widget target, App Group entitlements, source manifests and extension-aware release/profile validation. Run host/source checks; native build remains a separately recorded gate.
- [ ] Commit and open a linked PR; retain exact-head CI evidence.

## Task 2 — GET-381: sharing

**Files:** `Extensions/Share/*`, `SystemCaptureCore.swift`, extension project configuration and tests.

**Interfaces:** bounded `SystemCaptureInput` passes supplied originals plus editable text into the Task 1 journal; Save returns a locally durable receipt, and the main app drains on activation.

- [ ] Add tests for 20 items/25 MiB budget, byte/hash retention, canceled/stale owner and failed partial copies.
- [ ] Implement provider loading, preview/edit, URL provenance, Save/Cancel and sign-in fallback. No URL crawling, network upload or model calls in the extension.
- [ ] Verify original recovery and packaging, commit on a stacked branch and open its linked PR.

## Task 3 — GET-382: continuous recording

**Files:** `SystemRecording.swift`, `RecordingActivity.swift`, widget Live Activity, shared session-specific intents, capture integration and tests.

**Interfaces:** `SystemRecordingCoordinator` owns an actual recorder, account generation and ActivityKit projection; `FinishSystemRecordingIntent` targets an exact opaque session ID. Finished originals enter the Task 1 journal, with no creation wait or automatic transcription.

- [ ] Test session-specific start/finish/interrupt decisions and the proposed 60-minute limit.
- [ ] Implement background recording, active-activity requirement, finite timer, generic layouts, finish serialization and interruption/dismissal recovery. Do not replace GET-376's in-app recognizer.
- [ ] Prevent simultaneous in-app/system microphones, expose a reachable active-session panel and restore a draft after termination. Verify source/host rules; record physical/background acceptance as unresolved until run.
- [ ] Commit/open linked stacked PR.

## Task 4 — GET-383: local reminders

**Files:** `RecordReminderCore.swift`, `RecordReminders.swift`, reminder views, original detail/settings and tests.

**Interfaces:** exact-owner/version `RecordReminder` journal; local scheduler; authenticated Snooze/Mark Reviewed; contextual router that never references/sends automatically.

- [ ] Test exact-version target, UTC instant preservation, deduplication, cancellation and account-generation rejection.
- [ ] Implement requested permission, generic local notifications, reminder editor/list, actions and logout cleanup. Keep optional ambient prompts off and remote results unadvertised.
- [ ] Run applicable checks, obtain independent review across all slices, fix confirmed issues, commit and open linked stacked PR.

## Execution ledger

- Baseline: fetched `origin/main` at `01c67c1`; isolated worktree. Research commit copied so the accepted spec travels with the code.
- Pre-flight: all slices consume Task 1's account generation and journal. Reminders store pointers, never originals; voice/sharing stage originals. No task receives session credentials in shared storage.
- Ruling: supersede the spec's five-second creation Undo and device-only caption assumptions using current GET-376 owner instructions; system-original capture does no recognition/provider call.
- Ruling: native execution is serial in this session under existing authorization; no extra plan-approval question. Independent review remains required.
- Resources: incident pause retained; 39+ GiB free, high Node count/swap. Full builds and runtime acceptance deferred to valid resource/CI gates, not marked passed.
- Source delivered for all four tasks; focused filesystem/state/reminder host suites and extension profile checks passed. New app services/forms and both extensions passed iOS type checking. Full app/build/runtime and latest-head CI remain gates, so task completion checkboxes are not used as release acceptance.
- Ruling: use one integration PR with four small feature commits and four linked issues. Account routing, microphone ownership and multi-target signing need the same final review/acceptance; intermediate commits are not separately shipped.
- Ruling: continuous original-only recording is a deliberate system/menu mode. Leave the active GET-376 in-app voice/provider workflow in its own branch; share the microphone gate and review integration after that head is ready.
- Review corrections: use a locked-device-readable opaque revocation marker; buffer cold navigation until identity restoration; navigation never starts a microphone. Focused tests exercise marker independence and the shared navigation buffer.
- Full evidence and distribution prerequisites: [implementation record](../../ios-system-capture-2026-11-04.md).
- Upstream integration: merged `426a632` (GET-376, the 0.1.11 publication record and GET-378). Conflict resolution retains cloud captions, no creation shelf, session restoration, the Keychain CI gate, system entries and both extension targets. Full native acceptance of those earlier changes is not transferred to this head.
- Review follow-up: guard reminder reconciliation with mutation revisions and in-flight install state; old snapshots cannot pause a newly installed request or prematurely activate a preparing one.
