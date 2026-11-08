# Compact native capture implementation plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> Execution: implement inline in this session, with a fresh final code review.

**Goal:** Apply owner-selected A, configurable shortcuts, front-camera video diaries and adaptive original media.
**Architecture:** Keep the existing workspace, records and immutable source model. Add small presentation components and account-bound video draft storage; reuse ServiceClient idempotent uploads/record creation.
**Tech Stack:** SwiftUI/UIKit/AVKit, native iOS 26.0+; Foundation-only policy/storage tests on macOS.
**Spec:** docs/superpowers/specs/2026-10-31-native-compact-capture-design.md

## Constraints and review focus

Preserve exact originals and reference versions. Never auto-interpret video. Keep menu navigation after replacing the page switch with search. Check duplicate/invalid shortcut persistence; panorama/portrait/EXIF dimensions and rotation; cancelled/denied/unavailable camera; oversize/restarted drafts and lost save acknowledgements; account switches at every asynchronous upload/save boundary.

- [x] Add and test CaptureShortcut configuration and aspect-fit sizing policy in NativeCaptureCore.swift / Tests/NativeCaptureTests.swift.
- [x] Apply compact header/dock and configurable settings; retain explicit page navigation and accessible targets.
- [x] Add VideoDiaryStore.swift and VideoDiaryCapture.swift: account-scoped exact-byte staging, upload checkpoint, frozen queued capture, explicit save/recovery, native front camera and permission handling. Add storage regression tests before implementation.
- [x] Add adaptive image preview/full-screen viewing; reduce draft tiles and repeated composer copy while keeping photo-AI explicit in preview.
- [x] Wire all new sources into simulator/release builds and tests. Run native suite, build and source/document checks; inspect actual synthetic simulator UI in portrait/landscape and camera-unavailable mode.
- [x] Obtain fresh code review, fix material issues, update decisions/design/delivery evidence and provide screenshots.

## Execution record

Native policy/storage tests were observed RED before implementation, then GREEN. The full native run passed 268 checks plus three fixture helper tests; final simulator build passed. Independent review found two material issues, both fixed; no findings were deferred. Actual UI inspection caught and corrected Boolean/payload photo presentation and rotation-offset issues, then repeated the same routes successfully.

Implementation choices: use existing native camera UI with front preference, preserve video locally under the existing 30 MB service upload cap, and keep video out of automatic AI/ASR. The owner confirmed configurable shortcuts; occupied actions swap positions to preserve three unique entrances. Physical camera/audio acceptance and publication remain separate.
