# Shared Web and Mac page transitions — November 14, 2026

The owner reported unstable or garbled-looking content while switching pages and requested the existing dedicated test dataset in the local preview. [GET-557](https://linear.app/getyak/issue/3fea1563-1be3-444a-b721-4fadc00577cf) tracks this source repair and the separate local data operation.

The reproduced failures concern appearance and navigation state, rather than a confirmed source-text encoding error. A cold desktop could mount before its styles and imported styles finished. A departed conversation could report its late failure on Settings. A superseded Previous conversation could reopen Agents over a newer page. Directory responses replaced a focused search input, losing words typed after submission and Chinese composition state.

The common application keeps a short opening surface until all required styles, including imports, are ready. A failed appearance load is recoverable through Try again. One stable readiness promise survives this retry and settles when the actual shared application is ready or has been disposed. The host-facing controller remains synchronous and retains its existing methods; Web and Mac use the same lifecycle.

Workspace navigation checks the captured identity, generation and controller after asynchronous work. Departed failures are ignored; current failures remain visible. Close callbacks continue only after a committed close. Inspector and Previous conversation continuations cannot replace newer navigation. Conversation-directory result rows can refresh while the actual search form, input and filter remain mounted, preserving focus, unsent query text and input composition.

Synthetic real-HTTP browser checks cover cold and failed imported styles, readiness after retry, delayed results, stale request and Inspector failures, superseded multi-step navigation, Unicode originals and retained drafts. Existing draft, recording, discussion, settings and shared-host checks remain required. Private test-account originals are not fixtures or screenshots. The local import keeps account identities separate, verifies record fields and original bytes, checks replay and preserves existing processing permissions without requesting AI or transcription. Its operational receipts and source mappings remain outside Git.

This source change does not deploy the private service or replace an installed Mac/iOS app. Actual local-preview activation, final PR checks, review and import results are recorded separately from source implementation.
