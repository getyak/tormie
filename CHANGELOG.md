# Changelog

## Unreleased

- Keep different verified provider emails in separate accounts, reject historical cross-email bindings and stop startup before background work when stored ownership is inconsistent.
- Bind browser reads, writes, media and provider-link navigation to the intended account; retain queued originals under their original owner after a cookie changes.

## 0.1.5 — 2026-11-01

- Start a voice recording directly from the bottom microphone. Tap again to cancel, or hold and release to finish; slide up to cancel a held recording.
- Review the stopped original in a compact sheet with local playback, a primary original-save action and separate transcription. Larger text expands the sheet; failed saves retain the original.
- Keep cancellation stable near the gesture boundary and show distinct tap/hold feedback.
- Close a card editor with the keyboard without resizing the background list. A visible grabber and native keyboard dismissal make the return path clearer.
- Include compact configurable capture shortcuts, aspect-fitted original photos and recoverable video capture dependencies used by the native capture workspace.

The 0.1.5 candidate excludes unfinished Agent, onboarding, connections, Web and server changes. It targets the existing internal Private Preview group only; physical-device acceptance remains separate.
