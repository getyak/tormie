# Conversation composer implementation plan

**Goal:** Deliver text, image and voice composing with real durable originals, explicit transcription and recoverable sends.
**Architecture:** Extend immutable source presentation; stage account-bound media/drafts; reuse existing original creation and message outbox; isolate native composer, voice and attachment views.
**Tech Stack:** Existing SwiftUI/UIKit/PhotosUI/AVFoundation iOS 26 and Node service. No dependency or infrastructure changes.
**Spec:** docs/superpowers/specs/2026-10-31-conversation-composer-design.md

## Review focus

Old cache decoding; media byte limits/path traversal; lost upload/record/message acknowledgements; draft changes during send/account replacement; caption/transcript separation; images unsupported by a text-only model; keyboard and large text; cancellation without data loss.

- [x] Add immutable source media/purpose and model modality boundaries; meaningful server tests and received-media Web rendering.
- [x] Add account-bound chat media/draft store and resumable queued media with native persistence, isolation and retry tests.
- [x] Integrate upload → durable original → message with stable payloads/IDs and source snapshots; preserve newer drafts and prevent imported/attached feedback.
- [x] Build the text/photo/file composer, full draft editor, draft previews and sent media surfaces with accessible targets.
- [x] Add record/stop/playback/recovery and explicit transcription-to-attachment; retain original and derived layers.
- [x] Validate synthetic real-service flows in simulator, run suites/build and write the final acceptance record with limitations. See `docs/conversation-composer-2026-10-31.md` for evidence and unverified device/keyboard behavior.
