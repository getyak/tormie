# Compact native capture and media

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Status: owner selected direction A and requested implementation on October 31, 2026. The owner also confirmed configurable bottom shortcuts.

Use a compact neutral native glass title, visually matched 34 pt side controls inside 44 pt targets, and search on the right. Keep both workspace pages reachable from the menu and paging. Replace the three separate green capture controls with one 164 × 52 pt glass toolbar. Its three unique actions are configurable in Settings; defaults are Write, Voice, Add. Keep the configured middle action accessible when collapsed and keep all controls reachable with VoiceOver.

Add a Video diary action to Add and the workspace menu. Use native camera controls, front camera by default when available, deliberate record and stop, local original preview and explicit Save. Preserve the original in an account-scoped recoverable draft before upload; freeze retries and do not send video for AI or transcription. Camera and microphone permission failures offer recovery. Simulator camera absence is an honest unavailable state, with existing-video import available. Keep the existing 30 MB service boundary; oversize files remain locally recoverable/exportable.

Images retain orientation and aspect ratio in records, sent messages and original inspection. Compact draft tiles are 60 pt with a full-image preview; ordinary images fit a content-aware bounded frame, including panoramas, portraits and device landscape. Add a full-screen aspect-fit viewer with zoom. No original pixels are edited. Remove repeated attachment explanation paragraphs from the chat composer; explicit photo-AI consent moves to the intentional photo-preview action and stays off by default. Existing originals, versions, source inspection and draft account isolation remain intact.

No deployment, upload to TestFlight or real camera acceptance is implied. Verify native regression tests and simulator build, use only synthetic media for screenshots, and report camera/device limits separately.
